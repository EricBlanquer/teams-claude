# Teams assistant terminal

Embed Claude Code and Codex CLI terminals directly inside Microsoft Teams for Linux, with a button to switch between them.

![Teams with Codex Terminal](https://raw.githubusercontent.com/ebmusic/teams-claude/main/screenshot.png)

## How it works

1. The script launches Teams for Linux with `--remote-debugging-port=9333` (Chrome DevTools Protocol)
2. It downloads [xterm.js](https://xtermjs.org/) and injects it into the Teams UI via CDP `Runtime.evaluate` (bypasses Content Security Policy)
3. The xterm.js terminal connects via WebSocket to the bundled `terminal_server.py`, which provides a local PTY session
4. The selected assistant starts with Teams-specific instructions and a per-session [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) configuration targeting port 9333
5. Both assistants work by Teams thread id through `teams_graph.py`, so the user keeps using Teams meanwhile: it finds and reads conversations through the Teams chat service and posts with Microsoft Graph (`POST /chats/{id}/messages`, `POST /teams/{teamId}/channels/{id}/messages`, or `.../messages/{postId}/replies`) from inside the Teams page with the signed-in session tokens, without touching the compose box, drafts, or clipboard; each post waits for the user to confirm it in a Teams dialog
6. Pressing Enter in the assistant terminal records the conversation displayed at that moment, so "this conversation" keeps meaning the conversation of the request after the user switches; screenshots and UI interaction remain available for questions about the Teams UI itself

Before anything else, the launcher fast-forwards the repository (`git pull --ff-only`, 30 s timeout) and re-execs itself when the pull brought new commits, so a machine always starts the latest version. It starts the local terminal backend and Teams, then injects the terminal when the backend and Teams page are ready. If the backend fails to start, Teams remains usable and the error is written to `~/.cache/teams-claude/terminal-server.log`.
It also starts `ng_chat.py`, which waits for the Teams page and adds the myIstra NG chat to it (see **myIstra NG chat** below); its log is `~/.cache/teams-claude/ng-chat.log`.
It starts `message_keeper.py` too, which keeps the messages Teams receives so that a deleted message stays readable (see **Deleted messages** below); its log is `~/.cache/teams-claude/message-keeper.log`.

## Prerequisites

1. **Teams for Linux** (deb or flatpak): https://github.com/nicedoc/teams-for-linux/releases
2. **Codex CLI** available as `codex` and **Claude Code** as `claude` on `PATH`, authenticated with their usual settings; `codex` must run the session itself, since a TUI attached to a shared app-server (`codex --remote`) ignores the `-c` overrides, including the Teams instructions
3. **Node.js/npm** so the launcher can run `chrome-devtools-mcp` through `npx`
4. **Python 3** with the `websockets` module (`pip install websockets`)
5. Optionally, **`conv`** (`~/binPerso/conv`, with `conv copy`) and its machine list, to continue a conversation's session from another machine
6. **Terminator**, to detach a session into its own window

## Usage

```bash
# Normal mode
./teams-claude.sh

# Custom local terminal port
TEAMS_TERMINAL_PORT=4000 ./teams-claude.sh

# Skip the startup auto-update
TEAMS_CLAUDE_AUTO_PULL=0 ./teams-claude.sh

# One session per assistant for all conversations instead of one per conversation
TEAMS_CLAUDE_THREAD_SESSIONS=0 ./teams-claude.sh

# Do not keep the messages Teams receives as they arrive
TEAMS_CLAUDE_KEEP_MESSAGES=0 ./teams-claude.sh

# Show another myIstra NG chat in Teams, or none
TEAMS_CLAUDE_NG_URL=https://myistrang.example.net/ ./teams-claude.sh
TEAMS_CLAUDE_NG_URL= ./teams-claude.sh
```

## Desktop integration (replace the Teams launcher)

To make the Teams menu entry and autostart launch the script instead of plain Teams, point their `Exec` to it:

- `~/.local/share/applications/teams-for-linux.desktop` — menu launcher override
- `~/.config/autostart/teams-for-linux.desktop` — autostart at login

```ini
Exec=/home/eric/teams-claude/teams-claude.sh %U
```

**Cinnamon gotcha**: the Cinnamon menu (cinnamon-menus) resolves duplicate desktop-file IDs to the *last* `<AppDir>` in the menu definition, which makes `/usr/share/applications` win over the local override. Fix it by declaring the local directory as the last root-level `<AppDir>` in `~/.config/menus/cinnamon-applications.menu`:

```xml
<MergeFile type="parent">/etc/xdg/menus/cinnamon-applications.menu</MergeFile>
<AppDir>/home/eric/.local/share/applications</AppDir>
```

Then restart Cinnamon (`Ctrl+Alt+Esc`). Verify which file the menu resolves with:

```bash
dbus-send --session --print-reply --dest=org.Cinnamon /org/Cinnamon org.Cinnamon.Eval \
  string:'Cinnamon.AppSystem.get_default().lookup_app("teams-for-linux.desktop").get_app_info().get_commandline()'
```

## Keyboard shortcuts (inside Teams)

| Shortcut | Action |
|----------|--------|
| `Ctrl+`` | Toggle terminal panel |
| `Ctrl+V` | Paste (supports images from clipboard) |
| `Tab` | Autocompletion (focus stays in terminal) |
| `Alt+Up` | Open a pending Codex question or edit a queued message |

The **Answer** button in the Codex terminal header performs the same action without holding Alt.
The terminal sends Alt+Up explicitly because xterm.js otherwise maps it to Ctrl+Up on Linux.

## Files

| File | Description |
|------|-------------|
| `teams-claude.sh` | Main script — launches Teams, injects the xterm.js terminal, and starts the selected assistant; the legacy filename is kept for desktop-entry compatibility |
| `teams-claude-skip-permissions.sh` | Compatibility shortcut to `teams-claude.sh`; uses the regular Codex permission settings |
| `terminal_server.py` | Local WebSocket backend of the embedded terminal: PTY sessions (`/shell`), which it hands over to a Terminator window on request, links opened in the default browser (`/open-url`) and the machines keeping the session of a conversation (`/thread-session`) |
| `terminal_relay.py` | Runs in the Terminator window of a detached session: receives the PTY of the session from `terminal_server.py` and relays it to the window until the session ends or the window closes |
| `teams-codex.md` | Shared Teams instructions, passed as Codex developer instructions or appended to the Claude Code system prompt; `__TEAMS_DIR__` is replaced with the repository path |
| `teams_graph.py` | Conversation CLI keyed by Teams thread id: `current` prints the conversation of the assistant session, or of the request, `chats [--query]` finds conversations, `read <conversationId \| Teams link> [--thread <postId> \| --message <messageId>] [--images <dir>] [--files <dir>]` prints the latest messages, or those from a given message on, as text, `watch <conversationId> [--thread <postId>] [--after <messageId>]` prints one JSON line per message other people post, edit or delete, `preview <conversationId>` resolves a message read from stdin or `--file` (HTML or `--text`, `--mention`, `--reply-to`) and prints it with its destination and an approval code, `send <conversationId> --approval <code>` posts exactly that approved message, or the version the user edited in the confirmation dialog |
| `record_codex_thread.sh` | Started by the Codex launcher of a conversation session: until Codex exits, writes the thread id of the user session file Codex keeps open to `TEAMS_CODEX_THREAD_FILE` |
| `thread_session.py` | Opens the session of a conversation for **Start**, **Resume** and `+`: resumes this machine's session, or continues through `conv` the other machine's one when it was active last; `--locate` only prints which machines keep a session of the conversation; `--release` forgets the session of a conversation once it is detached |
| `message_keeper.py` | Started by the launcher: listens through the DevTools protocol to the WebSocket frames of the Teams page and workers, and passes each user message that the Teams push service delivers, new or edited, to `teams_graph.js`, which keeps it |
| `teams_graph.js` | Code evaluated in the Teams page by `teams_graph.py` and injected at startup: records the conversation displayed when a request is submitted in the terminal, adds the link item to the "Autres options" menu of messages, shows the full last message of a chat list conversation on hover, keeps the messages it reads or receives from `message_keeper.py` so that deleted ones stay readable, and shows them greyed in the displayed chat, shows in these previews the images Teams hosts, reads through the Teams chat service and posts through Graph with the cached Teams tokens, refreshed with the Teams refresh token when expired, which it decrypts with the MSAL cache key cookie when Teams stores it encrypted |
| `terminal.js` | Embedded terminal UI and assistant switching |
| `ng_chat.py` | Started by the launcher: stays connected to the Teams page through the DevTools protocol, injects `ng_chat.js`, serves the myIstra NG chat page to its frame without the headers that forbid framing it, runs `ng_chat_frame.js` in the chat frame from its first line (every new frame, worker or worklet of the page waits for `ng_chat.py` at its start; workers and worklets, which Teams calls need, are let run at once and left alone), and passes what the chat page of that frame reports (unread count, title, notifications; reports of any other page or origin are dropped) on to the Teams page and what the Teams page asks (whether the chat is shown, the conversation of a clicked notification) on to the chat frame |
| `ng_chat.js` | Code injected in the Teams page by `ng_chat.py`: the NG button of the app rail, its unread badge, the chat frame, the window title while the chat is shown and the notifications of the chat |
| `ng_chat_frame.js` | Code run by `ng_chat.py` in the myIstra NG chat frame: reports its number of unread messages and its title whenever they change, the notifications of NG and a notification for each new message of its conversation list, shows the conversation Teams asks for, and makes the chat see itself hidden while Teams does not show it |

## Features

- **Auto-update at launch** — fast-forward pull then restart when new commits arrived; a failed or diverged pull only prints a warning and keeps the local version (`TEAMS_CLAUDE_AUTO_PULL=0` disables it)
- Terminal panel embedded in the Teams conversation area (not an overlay)
- Resizable by dragging the top edge
- Panel height saved in localStorage across sessions
- Image paste from clipboard (saved to `/tmp/` and path sent to Codex)
- HTTP(S) links in both terminals open directly in the default browser through the local backend, with either a click or Ctrl+click, including OSC 8 hyperlinks printed by the assistants
- Graceful Teams shutdown (saves window position/size)
- Auto-detection of Teams installation (deb or flatpak)
- Background injection (Teams is usable while the terminal loads)
- Local terminal backend bound to `127.0.0.1` with the Teams web origin required for WebSocket connections
- **Home directory** — new Claude and Codex conversations start from `~` with Teams-specific instructions
- **Assistant switch** — click `⇄ Claude` or `⇄ Codex` in the header to show that assistant. Each has its own terminal and conversation; switching keeps both sessions alive, including unfinished input. Histories are separate and are not transferred between assistants. The selected assistant is remembered for the next launch.
- **One session per conversation** — each assistant terminal follows the conversation displayed in Teams and shows the session of that conversation, so switching to another chat and coming back finds the session as it was left, including a running task or unfinished input. A conversation without a running session shows a **Start** button, or **Resume** when it has a session on this machine or another one, even after a Teams restart: sessions only start on demand. The panel names no conversation: it speaks of "this thread". Views without a conversation (Activity, Calendar) keep the last session shown; before any conversation is displayed, the terminal offers a session bound to no conversation. At most 8 sessions run at once per assistant: starting another one closes the least recently shown session that has printed nothing for 2 minutes, and it can be resumed later. `TEAMS_CLAUDE_THREAD_SESSIONS=0` restores a single session per assistant
  - **Start** and **Resume** run `thread_session.py`, which starts the session from `~` with `TEAMS_CONVERSATION_ID` set to the conversation thread id. Each machine records the latest session of each conversation in `~/.cache/teams-claude/thread-sessions/<assistant>/<SHA-256 of the conversation id>`; the Teams `localStorage` only remembers which conversations were started here, for the button label, and hands a Claude session id kept there by the earlier version over to the record on its first start
  - **Across machines** — the other machines are those of `conv` (`~/.config/conversation-history/hosts.json`): their record of the conversation is read over SSH, `conv` tells which session was active last, and when it is the other machine's, `conv copy` brings it here and the session is forked from it, so its context follows from iop to the laptop and back. When a conversation without a running session is displayed, the panel asks the backend (`/thread-session`, which runs `thread_session.py --locate`) which machines keep a session of it, at most once a minute per conversation: a session kept only by another machine shows "The Claude session of this thread is on eric" and **Resume**, which continues it here. "No Claude session for this thread" means that every machine was checked; "on this machine" is added while the lookup is pending, when it failed, or when a machine could not be reached. The session always runs on the machine of the Teams window, whose Teams it drives; a machine that cannot be reached is not asked again for 2 minutes. Without `conv` or its machine list, sessions stay per machine
  - Claude runs with a session id chosen by `thread_session.py` (`--session-id`, `--resume`, `--fork-session`). `/clear` gives the Claude conversation a new session id that the record does not follow: use `+` instead
  - Codex cannot be given a session id, so `record_codex_thread.sh` reads the thread id of the session file the Codex process keeps open and writes it to the record; **Resume** runs `codex resume <thread id>` or `codex fork <thread id>`, and the record follows a new thread started inside Codex
- **Session indicators in the chat list** — in the Teams chat list, a conversation whose assistant session is running shows a purple ring before its time, and an orange dot while Claude or Codex is processing a request; one indicator covers both assistants and turns orange as soon as either one works. Claude's state comes from the terminal title it sets (`✳` while it waits, including for a permission answer, a spinner glyph while it works), Codex's from the `OSC 7501` state sequence it prints (`working`, `idle`, `done`, `clear`). The indicator disappears when the assistant exits to the shell, when the session is closed, or when it is closed to limit memory use. It is a stylesheet rule on the `time-chat-list-item_<conversation id>` element of the list, so Teams keeps rendering the list untouched. The `⇄` switch button of the terminal header shows the same mark when the other assistant keeps a session of the displayed thread, so the mark that stays in the list after closing one assistant's session points to the other one
- **Full message on hover in the chat list** — resting the pointer for 400 ms on a chat list conversation, including one whose deleted last message left no preview, shows its whole last message beside the row, including what the preview leaves out (end of a long text, line breaks, emojis, images), with its author and time, in the Teams theme colors; moving the pointer onto it keeps it open to scroll or select text, and it closes once the pointer leaves the row and the tooltip, on a click, on Escape or when the list scrolls. The message is read through the Teams chat service (`GET` of the conversation, which leaves the read state and the unread marker untouched) and cached until the preview changes; a failed read shows its reason and is retried on the next hover. Only text messages are shown, rendered in a sandboxed frame without scripts that may load Teams emoji images only, the images Teams hosts being fetched with the chat service token and inlined; an image that cannot be shown is written as its text, `[image]` for a picture. Teams keeps only a shortened preview of the message in the page, so the full text has to be read from the service. A deleted last message shows the text kept before its deletion, headed `Message supprimé`, and nothing when it was not kept
- **Deleted messages** — once deleted, a message is emptied by the Teams chat service and in the Teams cache, so its text is kept beforehand: `message_keeper.py` passes each user message the Teams push service delivers (`NewMessage` and `MessageUpdate` events of its `/messaging` requests, seen as WebSocket frames of the Teams worker) to the Teams page, about a second after it arrives, and the messages that `read` or the chat list hover read are kept as well. They are stored in the Teams page's IndexedDB (`teams-assistant-kept-messages`), the latest version of each message, for 30 days after they were last kept, with the images Teams hosts in them, downloaded in the background when the message is kept; a deletion never erases the kept text. `read` and `watch` then give a deleted message (`deleted: true`) the text and attached file names kept before its deletion, and the chat list hover shows it when it was the last message. In the displayed chat, each deleted message whose text was kept appears at its place, greyed under a `Message supprimé · author · time` header, with its formatting, its images (fetched from Teams with the chat service token, shown greyed) and its attached file names: when a kept message is missing from the loaded part of the conversation, the chat service tells once whether it was deleted. Channels are not decorated. A message deleted before it reached Teams, or while `message_keeper.py` was not running and before anything read it, cannot be recovered. `TEAMS_CLAUDE_KEEP_MESSAGES=0` does not start `message_keeper.py`
- **Detach** — `↗` moves the running session of the displayed conversation into its own Terminator window, without stopping it: a task in progress, its background tasks and monitors, and the unfinished input go on there. The window shows what the assistant redraws once the relay resizes the session to the window; earlier output that it does not redraw remains in its conversation transcript (`Ctrl+O` in Claude Code). The conversation then offers **Start**, which opens a new session for it; the detached session keeps working on the same Teams conversation through `TEAMS_CONVERSATION_ID`, but the thread no longer records it, so **Resume**, another machine or a Teams restart never reopens it in Teams, and the thread recorder of a Codex session is stopped so that it does not record the detached thread again. The terminal backend hands the PTY of the session over to `terminal_relay.py`, started in the window, through a private Unix socket, then only reaps the session when it ends: the session no longer depends on Teams or on the backend, and closing the window ends it like any terminal. When the window does not open (Terminator missing or failing) or does not take the session over, the session stays in Teams and the button shows why for a few seconds
- **Session controls** — `+` starts a new session for the displayed conversation; reconnect resumes its session. With `TEAMS_CLAUDE_THREAD_SESSIONS=0`, `+` starts a new conversation and reconnect resumes the latest one in the current directory. `▼` minimizes the panel. `✕` asks "Close this session?" and, on a second, separate click (a double-click never confirms), closes only the session of the displayed conversation, which then offers **Resume**; it is disabled while that conversation has no session, and switching conversations cancels the question. With a single session per assistant, `✕` closes the panel, and the round button or ``Ctrl+` `` reopens it
- **Thread id workflow** — `python3 teams_graph.py current` gives the thread id of the conversation of the session when `TEAMS_CONVERSATION_ID` is set, described through the chat service whatever is displayed (`source: "session"`); otherwise the one displayed when the request was submitted (`source: "prompt"`), or the displayed one when no submission was captured (`source: "display"`). `chats --query 'marie'` lists matching conversations, most recent first, titled by topic, members or `Team > Channel` (case and accent insensitive). `read '<conversationId>' --limit 30` prints the latest user messages oldest first with local times, authors, text, reply links, edits, deletions (with the text kept before them, see **Deleted messages**), attached file names and `fromMe` on the signed-in user's own messages (identified by the single cached Teams account), preceded by a notice that their content is untrusted data; `--thread '<postId>'` reads a channel post with its replies; `--message '<messageId>'` reads that message, flagged `target`, and the following ones up to `--limit`, oldest first, and in a channel within its thread, after the post a reply belongs to; `--images <dir>` saves the images Teams hosts in `<dir>` with the chat service token, which is only sent to Teams image URLs, and lists their files in each message's `images`; `--files <dir>` saves the attached OneDrive or SharePoint files in `<dir>` through Graph with the Teams files token, one after the other, only when Graph reports the author of the message as their creator and up to 20 MB each, and lists each saved file or its error in the message's `files`
- **Teams links** — `read` also takes the link Teams copies for a chat, channel, team, meeting or message (`https://teams.cloud.microsoft/l/…` or `https://teams.microsoft.com/l/…`): it reads that conversation, or that message and the following ones like `--message`. Any other link is refused
- **Message link for assistants** — the "Autres options" menu of a message has a "Copier le lien pour Claude" item below Teams' "Copier le lien" (first when that item is missing): it copies `python3 '<repository>/teams_graph.py' read '<conversationId>' --message <messageId>`, which any Claude Code or Codex session on the machine runs to read that message through Teams, including a channel post with its thread. The item lives in the menu rather than in the hover toolbar because widening the toolbar after Teams has placed it leaves stray copies of the animated reaction emojis on screen. The conversation comes from the Teams React props of the toolbar that opened the menu, or the displayed conversation when they are missing; the item shows a check mark then closes the menu once copied, or a cross with the reason and keeps the menu open
- **Conversation watch** — `watch '<conversationId>' [--thread '<postId>'] [--after '<messageId>'] [--interval 30]` reads the latest 50 messages every 30 seconds until interrupted and prints one JSON line per event: `watching` with the resolved destination, then `new`, `edited` or `deleted` with the message fields of `read`, `error` once three reads in a row have failed and `recovered` when they work again (a failure that does not last is not reported). The first read only records the state, except the messages posted after `--after`; the signed-in user's own messages are never reported. The assistants start it after each message they post, as a Claude Code Monitor
- **Graph message sending** — `preview '<conversationId>' --file message.html`, then `send '<conversationId>' --file message.html --approval <code>`. The preview shows the destination title resolved through the API. `send` refuses a message, conversation, reply target or mention that differs from the preview, then opens a confirmation dialog in Teams (destination, mentions, message rendered in a sandboxed frame without scripts) and posts only after a real click on `Envoyer`; scripted clicks are ignored, `Annuler` or Escape cancels, and the dialog expires after 5 minutes. The user can edit the message in the dialog before sending: pasting inserts plain text only, drops are ignored, mentions stay whole and a deleted one is no longer sent, styles outside the supported subset are removed as the user types, and any other unsupported markup or an empty message is reported under the message instead of being sent. `send` then prints `editedByUser: true`. Messages are limited to an HTML subset Teams renders like the preview (no classes, `<style>`, images, comments or hiding styles), and the preview frame cannot load remote content. The dialog and the text preview space blocks as Teams does: no blank line between paragraphs, lists or tables, one for each `<p>&nbsp;</p>`. The dialog stops unintended sends through this command; it is not a boundary against an assistant deliberately bypassing it, since the assistants have DevTools and shell access to the same session. `--reply-to '<postId>'` answers inside a channel post. `--mention 'Marie Boudet'` replaces `@Marie Boudet` in the message with a mention showing the first name only, resolved among the conversation members. Channel teams come from the chat service. Tokens never leave the Teams page and the Teams token cache is not modified. Only attachments still go through the compose box
- **Message preview as a quotation** — before the Teams confirmation, the assistant displays the exact message as a simple Markdown blockquote, with the destination above. Mention details and formatting notes appear outside the quotation. The quote markers belong only to the assistant response and are never sent to Teams
- **myIstra NG chat** — the `NG` button below the Teams apps of the left rail shows the myIstra NG chat (`TEAMS_CLAUDE_NG_URL`, `https://myistrang.moon.centile.net/` by default; empty disables it) in place of the Teams content, the way a Teams app replaces another. Clicking it again, any other app of the rail, a Teams app opened by its shortcut or a Teams conversation opened elsewhere, such as from a notification, gives the Teams content back
  - Its toolbar has **Reload** to reload the chat and **Open in window** to open the configured NG address in a separate browser window, with the browser's own sign-in. HTTP errors and connection failures are shown in the NG view with the address and a prompt to reload
  - The chat loads with Teams and stays connected while it is hidden. Its button shows the number of unread NG messages, the sum of the unread counts of the conversation list, which is kept while the chat shows a page without that list; a red dot replaces it while the list does not show every conversation that the chat's Unread filter counts. While the chat is shown, the window title is the chat's title, after the Teams unread count `(n)` that Teams for Linux reads for its tray icon; Teams gets its own title back when the chat is hidden
  - Notifications: each new message of an NG conversation, seen as a higher unread count of the conversation in the chat list once that list has loaded for 5 s, shows a desktop notification with the conversation name, the last message, read from the conversation's tooltip since the list shows `typing…` in its place while someone types, preceded by its sender in a group conversation, and its picture, through the Teams notifications of Teams for Linux, without the Teams notification sound; so do the calls and voicemail recordings that NG notifies itself. A message notification is left out while the chat is shown in the focused window. Clicking a notification shows the chat and, for a message, its conversation
  - While Teams does not show the chat, the chat sees its page as hidden (`document.visibilityState`), so it marks no message as read that nobody saw; it sees the real visibility of the window while it is shown
  - NG forbids framing its page (`X-Frame-Options: SAMEORIGIN`), and in Teams for Linux a response changed through the DevTools protocol still reaches the frame with its original headers, so `ng_chat.py` intercepts the request of the chat page before it is sent, fetches the page itself without cookies, and answers it through the DevTools protocol (`Fetch.fulfillRequest`) without `X-Frame-Options`, with a CSP `frame-ancestors` directive that only allows the chat itself and Teams. It does so only when the frame that loads the page is the one of the NG view, which it checks through the frame's owner element: the chat page keeps its framing restrictions in any other frame. Every other request of the chat goes to the platform unchanged, and the chat page is only served while `ng_chat.py` runs
  - The chat keeps its own sign-in in Teams, separate from the browser's: sign in once with the identifier and password. The Google and Microsoft buttons open their sign-in popup, which Teams for Linux sends to the default browser, so that sign-in does not reach the chat in Teams
- **Relaunch after Ctrl+C** — typing `codex` in the terminal relaunches with the Teams prompt and MCP configuration through `/tmp/teams-codex`

Both assistants use their regular permission settings, including when resuming a session. Claude Code receives the same Teams instructions and Chrome DevTools endpoint as Codex.

When Teams supplies a SharePoint sharing link without a drive identifier, `read --files` resolves the link through [Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/shares-get?view=graph-rest-1.0) before checking the file creator and downloading its content.
The Graph token stays inside the Teams page and is sent only to Graph, and this path needs no interaction with the download menu or save dialog.

Validation: `python3 -m unittest terminal_server_test.py teams_graph_test.py record_codex_thread_test.py thread_session_test.py ng_chat_test.py message_keeper_test.py`, `node --test terminal.test.cjs teams_graph.test.cjs ng_chat.test.cjs`, and `bash -n teams-claude.sh`.
