const vscode = require('vscode');
const { execFile } = require('child_process');

const FIELD_SEP = String.fromCharCode(31);
const ROW_SEP = String.fromCharCode(30);
const SIDEBAR_CONTAINER_ID = 'vscodeMusic';
const SIDEBAR_VIEW_ID = 'vscodeMusic.playerView';

function escapeAppleScriptString(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function runAppleScript(lines) {
  return new Promise((resolve, reject) => {
    const args = [];
    for (const line of lines) {
      args.push('-e', line);
    }

    execFile('osascript', args, { maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const details = stderr?.trim() || error.message || 'AppleScript execution failed';
        reject(new Error(details));
        return;
      }

      resolve((stdout || '').trim());
    });
  });
}

async function listPlaylistTracks(playlistName) {
  const escaped = escapeAppleScriptString(playlistName);
  const raw = await runAppleScript([
    'tell application "Music"',
    `set playlistName to "${escaped}"`,
    'if not (exists playlist playlistName) then',
    'return "__MISSING__"',
    'end if',
    'set targetPlaylist to playlist playlistName',
    'set outRows to {}',
    'repeat with t in tracks of targetPlaylist',
    `set end of outRows to (name of t) & "${FIELD_SEP}" & (artist of t)`,
    'end repeat',
    `set AppleScript's text item delimiters to "${ROW_SEP}"`,
    'set joinedRows to outRows as text',
    "set AppleScript's text item delimiters to \"\"",
    'return joinedRows',
    'end tell'
  ]);

  if (raw === '__MISSING__') {
    return null;
  }

  if (!raw) {
    return [];
  }

  return raw
    .split(ROW_SEP)
    .filter(Boolean)
    .map((row, idx) => {
      const [name = '', artist = ''] = row.split(FIELD_SEP);
      return {
        index: idx + 1,
        name,
        artist
      };
    });
}

async function playPlaylist(playlistName) {
  const escaped = escapeAppleScriptString(playlistName);
  const result = await runAppleScript([
    'tell application "Music"',
    `set playlistName to "${escaped}"`,
    'if not (exists playlist playlistName) then',
    'return "__MISSING__"',
    'end if',
    'play playlist playlistName',
    'return "ok"',
    'end tell'
  ]);

  return result === 'ok';
}

async function playTrackAtIndex(playlistName, index) {
  const escaped = escapeAppleScriptString(playlistName);
  const safeIndex = Number(index);
  if (!Number.isInteger(safeIndex) || safeIndex < 1) {
    throw new Error('Invalid track index.');
  }

  const result = await runAppleScript([
    'tell application "Music"',
    `set playlistName to "${escaped}"`,
    'if not (exists playlist playlistName) then',
    'return "__MISSING__"',
    'end if',
    'set targetPlaylist to playlist playlistName',
    'set trackCount to count of tracks of targetPlaylist',
    `if ${safeIndex} > trackCount then`,
    'return "__BAD_INDEX__"',
    'end if',
    `set targetTrack to track ${safeIndex} of targetPlaylist`,
    'play targetTrack',
    'return "ok"',
    'end tell'
  ]);

  if (result === '__MISSING__') {
    return 'missing';
  }

  if (result === '__BAD_INDEX__') {
    return 'badIndex';
  }

  return 'ok';
}

async function togglePlayPause() {
  return runAppleScript([
    'tell application "Music"',
    'if player state is playing then',
    'pause',
    'return "paused"',
    'else',
    'play',
    'return "playing"',
    'end if',
    'end tell'
  ]);
}

async function nextTrack() {
  return runAppleScript([
    'tell application "Music"',
    'next track',
    'return "ok"',
    'end tell'
  ]);
}

async function previousTrack() {
  return runAppleScript([
    'tell application "Music"',
    'previous track',
    'return "ok"',
    'end tell'
  ]);
}

async function toggleShuffle() {
  return runAppleScript([
    'tell application "Music"',
    'set shuffle enabled to not shuffle enabled',
    'if shuffle enabled then',
    'return "on"',
    'end if',
    'return "off"',
    'end tell'
  ]);
}

async function cycleRepeat() {
  return runAppleScript([
    'tell application "Music"',
    'if song repeat is off then',
    'set song repeat to all',
    'return "all"',
    'else if song repeat is all then',
    'set song repeat to one',
    'return "one"',
    'else',
    'set song repeat to off',
    'return "off"',
    'end if',
    'end tell'
  ]);
}

async function getPlayerState() {
  const raw = await runAppleScript([
    'tell application "Music"',
    'set playerStateText to (player state as text)',
    'set currentName to ""',
    'set currentArtist to ""',
    'set shuffleText to "off"',
    'set repeatText to "off"',
    'if (exists current track) then',
    'set currentName to name of current track',
    'set currentArtist to artist of current track',
    'end if',
    'if shuffle enabled then',
    'set shuffleText to "on"',
    'end if',
    'if song repeat is one then',
    'set repeatText to "one"',
    'else if song repeat is all then',
    'set repeatText to "all"',
    'end if',
    `return playerStateText & "${FIELD_SEP}" & currentName & "${FIELD_SEP}" & currentArtist & "${FIELD_SEP}" & shuffleText & "${FIELD_SEP}" & repeatText`,
    'end tell'
  ]);

  const [state = 'stopped', trackName = '', artist = '', shuffle = 'off', repeat = 'off'] = raw.split(FIELD_SEP);
  return { state, trackName, artist, shuffle, repeat };
}

async function getCurrentPlaylistName() {
  const raw = await runAppleScript([
    'tell application "Music"',
    'if not (exists current track) then',
    'return "__NO_TRACK__"',
    'end if',
    'try',
    'set containerName to name of container of current track',
    'if containerName is missing value or containerName is "" then',
    'return "__NO_PLAYLIST__"',
    'end if',
    'return containerName',
    'on error',
    'return "__NO_PLAYLIST__"',
    'end try',
    'end tell'
  ]);

  if (raw === '__NO_TRACK__') {
    return null;
  }

  if (raw === '__NO_PLAYLIST__') {
    return '';
  }

  return raw;
}

async function loadCurrentPlaylistIntoView(webviewHost, silent) {
  const playlistName = await getCurrentPlaylistName();
  if (playlistName === null) {
    if (!silent) {
      postError(webviewHost, 'No current track is playing.');
    } else {
      webviewHost.webview.postMessage({ type: 'status', message: 'Enter a playlist name or press Current.' });
    }
    return;
  }

  if (!playlistName) {
    if (!silent) {
      postError(webviewHost, 'Could not determine the current playlist from Apple Music.');
    } else {
      webviewHost.webview.postMessage({ type: 'status', message: 'Current track has no accessible playlist context.' });
    }
    return;
  }

  const tracks = await listPlaylistTracks(playlistName);
  if (!tracks) {
    if (!silent) {
      postError(webviewHost, `Current playlist "${playlistName}" is not directly accessible.`);
    } else {
      webviewHost.webview.postMessage({ type: 'status', message: 'Current playlist is not directly accessible.' });
    }
    return;
  }

  webviewHost.webview.postMessage({ type: 'setPlaylistName', playlistName });
  webviewHost.webview.postMessage({ type: 'tracks', tracks });
  webviewHost.webview.postMessage({ type: 'status', message: `Loaded current playlist: ${playlistName}.` });
}

function postError(panel, message) {
  panel.webview.postMessage({ type: 'error', message });
}

function postState(panel, state) {
  panel.webview.postMessage({ type: 'state', state });
}

function getWebviewHtml(webview) {
  const nonce = String(Date.now());
  const csp = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Apple Music Player</title>
  <style>
    html, body {
      height: 100%;
    }

    body {
      margin: 0;
      padding: 0;
      color: var(--vscode-sideBar-foreground, var(--vscode-foreground, #cccccc));
      background: var(--vscode-sideBar-background, var(--vscode-editor-background, #1e1e1e));
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      font-size: var(--vscode-font-size, 13px);
    }

    .view {
      height: 100%;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
    }

    .viewHeader {
      min-height: 28px;
      display: flex;
      align-items: center;
      padding: 0 8px;
      border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-panel-border, #3c3c3c));
      background: var(--vscode-sideBarSectionHeader-background, var(--vscode-editorGroupHeader-tabsBackground, transparent));
      color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-sideBar-foreground, #cccccc));
      letter-spacing: 0.3px;
      text-transform: uppercase;
      font-size: 11px;
      font-weight: 600;
    }

    .controls {
      padding: 8px;
      display: grid;
      gap: 6px;
      border-bottom: 1px solid var(--vscode-panel-border, #3c3c3c);
    }

    .row {
      display: flex;
      gap: 6px;
      align-items: center;
      flex-wrap: wrap;
    }

    input[type="text"] {
      flex: 1;
      min-width: 0;
      height: 22px;
      border-radius: 2px;
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background, #3c3c3c);
      color: var(--vscode-input-foreground, #cccccc);
      padding: 0 6px;
      outline: none;
      box-sizing: border-box;
    }

    input[type="text"]::placeholder {
      color: var(--vscode-input-placeholderForeground);
    }

    button {
      height: 22px;
      border-radius: 2px;
      border: 1px solid var(--vscode-button-border, transparent);
      padding: 0 8px;
      color: var(--vscode-button-secondaryForeground, var(--vscode-foreground, #cccccc));
      background: var(--vscode-button-secondaryBackground, var(--vscode-toolbar-hoverBackground, transparent));
      cursor: pointer;
      box-sizing: border-box;
    }

    button.primary {
      color: var(--vscode-button-foreground, #ffffff);
      background: var(--vscode-button-background, #0e639c);
      border-color: var(--vscode-button-border, transparent);
    }

    button:hover {
      background: var(--vscode-button-secondaryHoverBackground, var(--vscode-list-hoverBackground, #2a2d2e));
    }

    button.primary:hover {
      background: var(--vscode-button-hoverBackground, #1177bb);
    }

    .statusLine {
      min-height: 22px;
      padding: 0 8px;
      display: flex;
      align-items: center;
      border-bottom: 1px solid var(--vscode-panel-border, #3c3c3c);
      color: var(--vscode-descriptionForeground, #8c8c8c);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .listHeader {
      min-height: 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 0 8px;
      border-bottom: 1px solid var(--vscode-panel-border, #3c3c3c);
      color: var(--vscode-descriptionForeground, #8c8c8c);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }

    button:disabled {
      opacity: 0.6;
      cursor: default;
    }

    .tracks {
      flex: 1;
      margin: 0;
      padding: 0;
      list-style: none;
      overflow: auto;
    }

    .track {
      min-height: 22px;
      border: 1px solid transparent;
      border-radius: 3px;
      margin: 0 4px;
      display: flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      padding: 0 6px;
    }

    .track:hover {
      background: var(--vscode-list-hoverBackground, #2a2d2e);
      color: var(--vscode-list-hoverForeground, var(--vscode-sideBar-foreground, #cccccc));
    }

    .track.playing {
      background: var(--vscode-list-inactiveSelectionBackground, var(--vscode-list-activeSelectionBackground, #264f78));
      color: var(--vscode-list-inactiveSelectionForeground, var(--vscode-list-activeSelectionForeground, #ffffff));
    }

    .trackIndex {
      width: 24px;
      text-align: right;
      color: var(--vscode-descriptionForeground, #8c8c8c);
      font-variant-numeric: tabular-nums;
      flex: none;
    }

    .trackMain {
      min-width: 0;
      flex: 1;
      display: flex;
      align-items: center;
      gap: 8px;
      justify-content: space-between;
    }

    .trackName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .meta {
      color: var(--vscode-descriptionForeground, #8c8c8c);
      font-size: 11px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 45%;
      text-align: right;
    }

    .emptyState {
      padding: 8px;
      color: var(--vscode-descriptionForeground, #8c8c8c);
    }
  </style>
</head>
<body>
  <div class="view">
    <div class="viewHeader">Apple Music</div>

    <div class="controls">
      <div class="row">
        <input id="playlistInput" type="text" placeholder="Playlist name (exact)" />
      </div>

      <div class="row">
        <button id="loadBtn" class="primary">Load</button>
        <button id="loadCurrentBtn">Current</button>
        <button id="playPlaylistBtn">Play</button>
      </div>

      <div class="row">
        <button id="prevBtn">Prev</button>
        <button id="playPauseBtn">Play</button>
        <button id="nextBtn">Next</button>
        <button id="shuffleBtn">Shuffle Off</button>
        <button id="repeatBtn">Repeat Off</button>
        <button id="refreshBtn">Refresh</button>
      </div>
    </div>

    <div id="nowPlaying" class="statusLine">Player: stopped</div>
    <div id="status" class="statusLine">Load a playlist to start.</div>
    <div class="listHeader">
      <span id="playlistLabel">Tracks</span>
      <span id="trackCount">0</span>
    </div>

    <ul id="trackList" class="tracks">
      <li class="emptyState">No tracks loaded.</li>
    </ul>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const playlistInput = document.getElementById('playlistInput');
    const loadBtn = document.getElementById('loadBtn');
    const loadCurrentBtn = document.getElementById('loadCurrentBtn');
    const playPlaylistBtn = document.getElementById('playPlaylistBtn');
    const prevBtn = document.getElementById('prevBtn');
    const playPauseBtn = document.getElementById('playPauseBtn');
    const nextBtn = document.getElementById('nextBtn');
    const shuffleBtn = document.getElementById('shuffleBtn');
    const repeatBtn = document.getElementById('repeatBtn');
    const refreshBtn = document.getElementById('refreshBtn');
    const statusEl = document.getElementById('status');
    const nowPlayingEl = document.getElementById('nowPlaying');
    const trackListEl = document.getElementById('trackList');
    const playlistLabelEl = document.getElementById('playlistLabel');
    const trackCountEl = document.getElementById('trackCount');

    let tracks = [];
    let currentState = { state: 'stopped', trackName: '', artist: '', shuffle: 'off', repeat: 'off' };

    const savedState = vscode.getState();
    if (savedState && savedState.playlistName) {
      playlistInput.value = savedState.playlistName;
    }

    function currentPlaylist() {
      return playlistInput.value.trim();
    }

    function rememberPlaylist() {
      vscode.setState({ playlistName: currentPlaylist() });
    }

    function setPlaylistName(name) {
      playlistInput.value = name || '';
      rememberPlaylist();
      const label = currentPlaylist();
      playlistLabelEl.textContent = label ? 'Playlist: ' + label : 'Tracks';
    }

    function setStatus(message) {
      statusEl.textContent = message;
    }

    function isCurrentTrack(track) {
      if (!currentState || !currentState.trackName) {
        return false;
      }

      const currentName = String(currentState.trackName || '').toLowerCase();
      const currentArtist = String(currentState.artist || '').toLowerCase();
      const trackName = String(track.name || '').toLowerCase();
      const trackArtist = String(track.artist || '').toLowerCase();

      if (trackName !== currentName) {
        return false;
      }

      if (!currentArtist || !trackArtist) {
        return true;
      }

      return trackArtist === currentArtist;
    }

    function renderTracks() {
      trackListEl.innerHTML = '';
      trackCountEl.textContent = String(tracks.length);

      if (!tracks.length) {
        const empty = document.createElement('li');
        empty.className = 'emptyState';
        empty.textContent = 'No tracks in this playlist.';
        trackListEl.appendChild(empty);
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const track of tracks) {
        const li = document.createElement('li');
        const index = document.createElement('span');
        const main = document.createElement('div');
        const title = document.createElement('span');
        const meta = document.createElement('span');

        li.className = 'track';
        if (isCurrentTrack(track)) {
          li.classList.add('playing');
        }

        index.className = 'trackIndex';
        index.textContent = String(track.index);
        main.className = 'trackMain';
        title.className = 'trackName';
        title.textContent = track.name;
        meta.className = 'meta';
        meta.textContent = track.artist || 'Unknown Artist';

        main.appendChild(title);
        main.appendChild(meta);
        li.appendChild(index);
        li.appendChild(main);
        li.addEventListener('click', () => {
          vscode.postMessage({
            type: 'playTrack',
            playlistName: currentPlaylist(),
            index: track.index
          });
        });
        fragment.appendChild(li);
      }
      trackListEl.appendChild(fragment);
    }

    function updateNowPlaying(state) {
      currentState = state || { state: 'stopped', trackName: '', artist: '', shuffle: 'off', repeat: 'off' };
      const label = currentState.trackName
        ? currentState.trackName + (currentState.artist ? ' - ' + currentState.artist : '')
        : 'No track selected';
      nowPlayingEl.textContent = 'Player: ' + currentState.state + ' | ' + label;
      playPauseBtn.textContent = currentState.state === 'playing' ? 'Pause' : 'Play';
      shuffleBtn.textContent = currentState.shuffle === 'on' ? 'Shuffle On' : 'Shuffle Off';
      if (currentState.repeat === 'one') {
        repeatBtn.textContent = 'Repeat One';
      } else if (currentState.repeat === 'all') {
        repeatBtn.textContent = 'Repeat All';
      } else {
        repeatBtn.textContent = 'Repeat Off';
      }
      renderTracks();
    }

    function requirePlaylist(action) {
      const name = currentPlaylist();
      if (!name) {
        setStatus('Enter a playlist name first.');
        return;
      }
      action(name);
    }

    function loadPlaylistByName(playlistName) {
      setPlaylistName(playlistName);
      setStatus('Loading playlist...');
      vscode.postMessage({ type: 'loadPlaylist', playlistName });
    }

    loadBtn.addEventListener('click', () => {
      requirePlaylist((playlistName) => {
        loadPlaylistByName(playlistName);
      });
    });

    playlistInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        requirePlaylist((playlistName) => {
          loadPlaylistByName(playlistName);
        });
      }
    });

    playlistInput.addEventListener('blur', rememberPlaylist);

    loadCurrentBtn.addEventListener('click', () => {
      setStatus('Loading current playlist...');
      vscode.postMessage({ type: 'loadCurrentPlaylist' });
    });

    playPlaylistBtn.addEventListener('click', () => {
      requirePlaylist((playlistName) => {
        vscode.postMessage({ type: 'playPlaylist', playlistName });
      });
    });

    prevBtn.addEventListener('click', () => vscode.postMessage({ type: 'previousTrack' }));
    playPauseBtn.addEventListener('click', () => vscode.postMessage({ type: 'togglePlayPause' }));
    nextBtn.addEventListener('click', () => vscode.postMessage({ type: 'nextTrack' }));
    shuffleBtn.addEventListener('click', () => vscode.postMessage({ type: 'toggleShuffle' }));
    repeatBtn.addEventListener('click', () => vscode.postMessage({ type: 'cycleRepeat' }));
    refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refreshState' }));

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'tracks') {
        tracks = msg.tracks || [];
        renderTracks();
        setStatus('Loaded ' + tracks.length + ' track' + (tracks.length === 1 ? '' : 's') + '.');
      }
      if (msg.type === 'state') {
        updateNowPlaying(msg.state);
      }
      if (msg.type === 'status') {
        setStatus(msg.message || '');
      }
      if (msg.type === 'error') {
        setStatus(msg.message || 'Error.');
      }
      if (msg.type === 'setPlaylistName') {
        setPlaylistName(msg.playlistName || '');
      }
    });

    setPlaylistName(currentPlaylist());
    setStatus('Loading current playlist...');
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}

function attachMessageHandler(webviewHost) {
  if (webviewHost.__musicHandlerAttached) {
    return;
  }
  webviewHost.__musicHandlerAttached = true;

  webviewHost.webview.onDidReceiveMessage(async (message) => {
    try {
      if (process.platform !== 'darwin') {
        postError(webviewHost, 'VS Code Music currently supports macOS only.');
        return;
      }

      switch (message.type) {
        case 'loadPlaylist': {
          const playlistName = String(message.playlistName || '').trim();
          if (!playlistName) {
            postError(webviewHost, 'Playlist name is required.');
            return;
          }

          const tracks = await listPlaylistTracks(playlistName);
          if (!tracks) {
            postError(webviewHost, 'Playlist not found in Apple Music.');
            return;
          }

          webviewHost.webview.postMessage({ type: 'tracks', tracks });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'loadCurrentPlaylist': {
          const silent = Boolean(message.silent);
          await loadCurrentPlaylistIntoView(webviewHost, silent);
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'ready': {
          await loadCurrentPlaylistIntoView(webviewHost, true);
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'playPlaylist': {
          const playlistName = String(message.playlistName || '').trim();
          if (!playlistName) {
            postError(webviewHost, 'Playlist name is required.');
            return;
          }

          const played = await playPlaylist(playlistName);
          if (!played) {
            postError(webviewHost, 'Playlist not found in Apple Music.');
            return;
          }

          webviewHost.webview.postMessage({ type: 'status', message: 'Playing playlist.' });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'playTrack': {
          const playlistName = String(message.playlistName || '').trim();
          if (!playlistName) {
            postError(webviewHost, 'Playlist name is required.');
            return;
          }

          const result = await playTrackAtIndex(playlistName, message.index);
          if (result === 'missing') {
            postError(webviewHost, 'Playlist not found in Apple Music.');
            return;
          }
          if (result === 'badIndex') {
            postError(webviewHost, 'Track index is out of range.');
            return;
          }

          webviewHost.webview.postMessage({ type: 'status', message: `Playing track ${message.index}.` });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'togglePlayPause': {
          const state = await togglePlayPause();
          webviewHost.webview.postMessage({
            type: 'status',
            message: state === 'paused' ? 'Paused.' : 'Playing.'
          });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'nextTrack': {
          await nextTrack();
          webviewHost.webview.postMessage({ type: 'status', message: 'Skipped to next track.' });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'toggleShuffle': {
          const shuffle = await toggleShuffle();
          webviewHost.webview.postMessage({
            type: 'status',
            message: shuffle === 'on' ? 'Shuffle enabled.' : 'Shuffle disabled.'
          });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'cycleRepeat': {
          const repeat = await cycleRepeat();
          const messageText = repeat === 'one' ? 'Repeat one enabled.' : repeat === 'all' ? 'Repeat all enabled.' : 'Repeat disabled.';
          webviewHost.webview.postMessage({
            type: 'status',
            message: messageText
          });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'previousTrack': {
          await previousTrack();
          webviewHost.webview.postMessage({ type: 'status', message: 'Went to previous track.' });
          postState(webviewHost, await getPlayerState());
          return;
        }

        case 'refreshState': {
          postState(webviewHost, await getPlayerState());
          return;
        }

        default:
          return;
      }
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Unexpected error.';
      postError(webviewHost, messageText);
    }
  });
}

class MusicSidebarProvider {
  async resolveWebviewView(webviewView) {
    webviewView.webview.options = {
      enableScripts: true
    };
    attachMessageHandler(webviewView);
    webviewView.webview.html = getWebviewHtml(webviewView.webview);
  }

  async reveal() {
    await vscode.commands.executeCommand(`workbench.view.extension.${SIDEBAR_CONTAINER_ID}`);
    await vscode.commands.executeCommand(`${SIDEBAR_VIEW_ID}.focus`);
  }
}

function activate(context) {
  const sidebarProvider = new MusicSidebarProvider();
  const registerSidebar = vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_ID, sidebarProvider, {
    webviewOptions: {
      retainContextWhenHidden: true
    }
  });

  const openPlayer = vscode.commands.registerCommand('vscode-music.openPlayer', async () => {
    if (process.platform !== 'darwin') {
      vscode.window.showErrorMessage('VS Code Music currently supports macOS only.');
      return;
    }

    await sidebarProvider.reveal();
  });

  context.subscriptions.push(registerSidebar, openPlayer);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate
};
