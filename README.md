# VS Code Music

Small VS Code extension that adds a compact Apple Music player to the primary sidebar in VS Code.

Features:

- Load a playlist by name from Apple Music
- Load the currently playing playlist when available (`Current` button)
- Play an entire playlist
- Click a track to play it
- Play/pause, previous, next controls
- Shuffle on/off and repeat mode cycling (off/all/one)
- Current player/track status

## Requirements

- macOS (Apple Music app available)
- VS Code

## Run locally

1. Open this folder in VS Code.
2. Press `F5` to launch an Extension Development Host.
3. In the dev host, click the `Music` icon in the activity bar (primary sidebar).
4. Enter an Apple Music playlist name exactly as shown in Apple Music, then click `Load`.

Optional:

- Run `Music: Focus Apple Music Sidebar Player` to jump to the sidebar player view.

## macOS automation permission

On first use, macOS may ask for permission to allow VS Code (via `osascript`) to control Music. Grant permission so commands can run.

## Notes

- This extension is macOS-only by design.
- Playlist lookup is exact-name match.
- `Current` uses the container of the currently playing track, which may not map cleanly for radio/autoplay/mixed queue contexts.
