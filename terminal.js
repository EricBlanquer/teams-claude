(function installAssistantTerminals() {
    if (window.__teamsAssistantTerminals) return;
    var PROVIDERS = ['codex', 'claude'];
    var STORAGE_KEY = 'teams-terminal-provider';
    var THREAD_SESSIONS_ENABLED = '__THREAD_SESSIONS__' !== '0';
    var THREAD_SESSIONS_SUFFIX = '-thread-sessions';
    var THREAD_SESSION_LAUNCHER = '__TEAMS_DIR__/thread_session.py';
    var DISPLAYED_CONVERSATION = '__teamsAssistantDisplayedConversation';
    var CONVERSATION_VARIABLE = 'TEAMS_CONVERSATION_ID';
    var GENERAL_SLOT = 'general';
    var CONVERSATION_POLL_MS = 1000;
    var MAX_LIVE_SESSIONS = 8;
    var IDLE_SESSION_MS = 120000;
    var MAX_STORED_THREADS = 200;
    var SESSION_LOOKUP_MS = 60000;
    var DETACH_FAILURE_MS = 8000;
    var EARLIER_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    var BUTTON_COLOR = '#ccc';
    var STATUS_CONNECTING = '#f9e2af';
    var STATUS_CONNECTED = '#a6e3a1';
    var STATUS_DISCONNECTED = '#ff6b6b';
    var SESSION_LIVE = 'live';
    var SESSION_WORKING = 'working';
    var SESSION_INDICATOR_STYLE_ID = 'teams-assistant-session-indicators';
    var SESSION_INDICATOR_DELAY_MS = 300;
    var CHAT_LIST_TIME_PREFIX = 'time-chat-list-item_';
    var SESSION_MARK_SHAPE = 'display:inline-block;box-sizing:border-box;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle;';
    var SESSION_INDICATOR_BASE = 'content:"";' + SESSION_MARK_SHAPE;
    var SESSION_PULSE = 'teams-assistant-session-pulse';
    var SESSION_PULSE_RULE = '@media (prefers-reduced-motion:no-preference){@keyframes ' + SESSION_PULSE + '{50%{opacity:0.35;transform:scale(0.75);}}}';
    var SESSION_INDICATOR_STYLES = {
        live: 'border:2px solid #8a8a8a;',
        working: 'background:#3b82f6;animation:' + SESSION_PULSE + ' 1.6s ease-in-out infinite;'
    };
    var SESSION_STATE_WORDS = {live: 'running', working: 'working'};
    var HIDDEN_MARK = 'display:none;';
    var CLAUDE_WORKING_TITLE = /^[\u25A0-\u25FF]\uFE0F?\s/;
    var CLAUDE_IDLE_TITLE = /^\u2733\uFE0F?\s/;
    var CODEX_STATE_OSC = 7501;
    var CODEX_STATE = /^state=([a-z]+)(?::|$)/;
    var CODEX_STATES = {working: SESSION_WORKING, idle: SESSION_LIVE, done: SESSION_LIVE, clear: null};
    var panels = {};
    var activeProvider = 'codex';
    var sessionStates = {codex: {}, claude: {}};
    var sessionIndicatorTimer = null;

    function shellQuote(value) {
        return "'" + value.replace(/'/g, "'\\''") + "'";
    }

    function openLink(event, uri) {
        var linkSocket = new WebSocket('ws://localhost:__TERMINAL_PORT__/open-url');
        linkSocket.onopen = function() {
            linkSocket.send(JSON.stringify({url: uri}));
        };
        linkSocket.onclose = function(event) {
            if (event.code !== 1000) console.error('[Terminal] Could not open link in the default browser');
        };
    }

    function storedThreadSessions(storageKey) {
        try {
            var sessions = JSON.parse(localStorage.getItem(storageKey) || '{}');
            return sessions && typeof sessions === 'object' && !Array.isArray(sessions) ? sessions : {};
        } catch (ex) {
            return {};
        }
    }

    function startedHere(storageKey, key) {
        var entry = storedThreadSessions(storageKey)[key];
        return Boolean(entry && typeof entry === 'object');
    }

    function earlierSessionId(storageKey, key) {
        var entry = storedThreadSessions(storageKey)[key];
        return entry && EARLIER_SESSION_ID.test(entry.sessionId) ? entry.sessionId : null;
    }

    function rememberStart(storageKey, key) {
        var sessions = storedThreadSessions(storageKey);
        sessions[key] = {usedAt: Date.now()};
        var keys = Object.keys(sessions).sort(function(first, second) { return (sessions[second].usedAt || 0) - (sessions[first].usedAt || 0); });
        keys.slice(MAX_STORED_THREADS).forEach(function(old) { delete sessions[old]; });
        localStorage.setItem(storageKey, JSON.stringify(sessions));
    }

    function forgetStart(storageKey, key) {
        var sessions = storedThreadSessions(storageKey);
        if (!Object.prototype.hasOwnProperty.call(sessions, key)) return;
        delete sessions[key];
        localStorage.setItem(storageKey, JSON.stringify(sessions));
    }

    function cssString(value) {
        return '"' + value.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\a ') + '"';
    }

    function sessionIndicatorRules() {
        var combined = {};
        PROVIDERS.forEach(function(provider) {
            Object.keys(sessionStates[provider]).forEach(function(conversationId) {
                if (combined[conversationId] !== SESSION_WORKING) combined[conversationId] = sessionStates[provider][conversationId];
            });
        });
        return [SESSION_PULSE_RULE].concat(Object.keys(combined).sort().map(function(conversationId) {
            return '[id=' + cssString(CHAT_LIST_TIME_PREFIX + conversationId) + ']::before{' +
                SESSION_INDICATOR_BASE + SESSION_INDICATOR_STYLES[combined[conversationId]] + '}';
        })).join('\n');
    }

    function renderSessionIndicators() {
        sessionIndicatorTimer = null;
        var style = document.getElementById(SESSION_INDICATOR_STYLE_ID);
        if (!style) {
            style = document.createElement('style');
            style.id = SESSION_INDICATOR_STYLE_ID;
            (document.head || document.documentElement).appendChild(style);
        }
        var rules = sessionIndicatorRules();
        if (style.textContent !== rules) style.textContent = rules;
        refreshSwitchButtons();
    }

    function refreshSwitchButtons() {
        PROVIDERS.forEach(function(provider) {
            var entry = panels[provider];
            if (!entry) return;
            var conversationId = entry.conversation ? entry.conversation() : null;
            var states = sessionStates[entry.target];
            var state = conversationId && Object.prototype.hasOwnProperty.call(states, conversationId) ? states[conversationId] : null;
            entry.switchMark.style.cssText = state ? SESSION_MARK_SHAPE + SESSION_INDICATOR_STYLES[state] : HIDDEN_MARK;
            entry.switchButton.title = 'Switch to ' + entry.targetLabel + (state ? ': its session of this thread is ' + SESSION_STATE_WORDS[state] : '');
            entry.switchButton.setAttribute('aria-label', entry.switchButton.title);
        });
    }

    function setSessionState(provider, conversationId, state) {
        var states = sessionStates[provider];
        if (!conversationId || (states[conversationId] || null) === state) return;
        if (state) states[conversationId] = state;
        else delete states[conversationId];
        clearTimeout(sessionIndicatorTimer);
        sessionIndicatorTimer = setTimeout(renderSessionIndicators, SESSION_INDICATOR_DELAY_MS);
    }

    function claudeTitleState(title) {
        if (CLAUDE_WORKING_TITLE.test(title)) return SESSION_WORKING;
        return CLAUDE_IDLE_TITLE.test(title) ? SESSION_LIVE : null;
    }

    function codexOscState(data) {
        var match = CODEX_STATE.exec(data);
        return match && Object.prototype.hasOwnProperty.call(CODEX_STATES, match[1]) ? CODEX_STATES[match[1]] : undefined;
    }

    function displayedConversation() {
        var read = window[DISPLAYED_CONVERSATION];
        if (typeof read !== 'function') return null;
        try {
            return read();
        } catch (ex) {
            return null;
        }
    }

    function registerPanel(provider, panel, toggle, focus, follow, conversation) {
        var header = panel.children[1];
        var buttons = header.lastElementChild;
        var target = provider === 'codex' ? 'claude' : 'codex';
        var button = document.createElement('button');
        button.type = 'button';
        var targetLabel = target === 'claude' ? 'Claude' : 'Codex';
        button.textContent = '⇄ ' + targetLabel;
        var mark = document.createElement('span');
        mark.style.cssText = HIDDEN_MARK;
        button.prepend(mark);
        button.dataset.assistantSwitch = target;
        button.style.cssText = 'background:none;border:1px solid #888;color:inherit;cursor:pointer;border-radius:3px;padding:1px 8px;font:inherit;';
        button.onclick = function(event) {
            event.stopPropagation();
            activate(target, true);
        };
        button.ondblclick = function(event) { event.stopPropagation(); };
        buttons.prepend(button);
        panels[provider] = {
            panel: panel, toggle: toggle, focus: focus, follow: follow, conversation: conversation || null,
            target: target, targetLabel: targetLabel, switchButton: button, switchMark: mark,
        };
        refreshSwitchButtons();
        var close = Array.from(buttons.children).find(function(child) { return child.title === 'Close'; });
        if (close && close.onclick) {
            var originalClose = close.onclick;
            close.onclick = function(event) {
                originalClose.call(this, event);
                if (!panel.isConnected && panels[target] && panels[target].panel.isConnected) activate(target, true);
            };
        }
    }

    function activate(provider, focus) {
        if (PROVIDERS.indexOf(provider) === -1) return;
        if (!panels[provider] || !panels[provider].panel.isConnected) createTerminal(provider);
        if (!panels[provider] || !panels[provider].panel.isConnected) return;
        activeProvider = provider;
        PROVIDERS.forEach(function(name) {
            var entry = panels[name];
            if (!entry) return;
            var selected = name === provider;
            entry.panel.style.display = selected ? 'flex' : 'none';
            entry.toggle.style.display = selected && parseInt(entry.panel.style.height) === 0 ? 'flex' : 'none';
        });
        if (panels[provider].follow) panels[provider].follow();
        refreshSwitchButtons();
        localStorage.setItem(STORAGE_KEY, provider);
        if (focus) panels[provider].focus();
    }

    window.addEventListener('keydown', function(event) {
        if (event.key !== '`' || !event.ctrlKey) return;
        var entry = panels[activeProvider];
        if (!entry || !entry.toggle.isConnected) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        entry.toggle.click();
    }, true);

function createTerminal(provider) {
    var panelId = provider + '-terminal-panel';
    var label = provider === 'claude' ? 'Claude' : 'Codex';
    var threaded = THREAD_SESSIONS_ENABLED;
    var storageKey = 'teams-' + provider + THREAD_SESSIONS_SUFFIX;
    if (document.getElementById(panelId)) return;

    var TERMINAL_HOST = 'ws://localhost:__TERMINAL_PORT__/shell';
    var SESSION_LOOKUP_HOST = 'ws://localhost:__TERMINAL_PORT__/thread-session';

    // --- Find the main conversation area (grid-area: main) ---
    var mainArea = document.querySelector('[class*="AppLayoutArea"][class*="___e1b8f60"]') ||
        Array.from(document.querySelectorAll('[class*="AppLayoutArea"]')).find(function(el) {
            return getComputedStyle(el).gridArea.includes('main');
        });
    if (!mainArea) {
        var n = (window.__codexTermRetry = (window.__codexTermRetry || 0) + 1);
        if (n <= 120) { setTimeout(function() { activate(provider, false); }, 500); }
        else { console.error('[Codex Terminal] Could not find main area after retries'); }
        return;
    }
    window.__codexTermRetry = 0;

    mainArea.style.display = 'flex';
    mainArea.style.flexDirection = 'column';
    mainArea.style.overflow = 'hidden';
    Array.from(mainArea.children).forEach(function(child) {
        if (child.id === 'codex-terminal-panel' || child.id === 'claude-terminal-panel') return;
        if (child.offsetHeight > 50) {
            child.style.flex = '1';
            child.style.minHeight = '0';
            child.style.overflow = 'hidden';
        }
    });

    // --- Build UI ---
    var panel = document.createElement('div');
    panel.id = panelId;
    panel.style.cssText =
        'height:0;flex-shrink:0;' +
        'background:#1e1e2e;border-top:2px solid #6c5ce7;' +
        'display:flex;flex-direction:column;' +
        'transition:height 0.3s ease;overflow:hidden;';

    var header = document.createElement('div');
    header.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;' +
        'padding:4px 12px;background:#2d2b55;color:#e2e0f0;' +
        'font-size:12px;cursor:pointer;user-select:none;min-height:28px;' +
        'font-family:"Cascadia Code","Fira Code",Consolas,monospace;';

    var titleSpan = document.createElement('span');
    titleSpan.textContent = label + ' Terminal';
    titleSpan.style.fontWeight = 'bold';

    var statusDot = document.createElement('span');
    statusDot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:' + STATUS_DISCONNECTED + ';margin-left:8px;display:inline-block;';

    var titleLeft = document.createElement('div');
    titleLeft.style.cssText = 'display:flex;align-items:center;';
    titleLeft.appendChild(titleSpan);
    titleLeft.appendChild(statusDot);

    var btnContainer = document.createElement('div');
    btnContainer.style.cssText = 'display:flex;gap:6px;';

    function mkBtn(label, title) {
        var b = document.createElement('button');
        b.textContent = label;
        b.title = title;
        b.style.cssText =
            'background:none;border:1px solid #555;color:' + BUTTON_COLOR + ';cursor:pointer;' +
            'border-radius:3px;padding:1px 8px;font-size:12px;line-height:18px;display:inline-flex;align-items:center;justify-content:center;outline:none;';
        b.onmouseenter = function() { if (!b.disabled) b.style.background = '#444'; };
        b.onmouseleave = function() { b.style.background = 'none'; };
        b.onmouseup = function() { setTimeout(focusTerminal, 50); };
        return b;
    }

    if (provider === 'codex') {
        var answerBtn = mkBtn('Answer', 'Open pending question or edit queued message (Alt+Up)');
        answerBtn.id = provider + '-terminal-answer';
        answerBtn.onclick = function(e) {
            e.stopPropagation();
            sendAltUp();
            focusTerminal();
        };
        btnContainer.appendChild(answerBtn);
    }
    var reconnectBtn = mkBtn('\u27F3', 'Reconnect');
    var newConvBtn = mkBtn('\u002B', 'New conversation');
    var detachBtn = mkBtn('\u2197', 'Detach this session into its own window');
    var minimizeBtn = mkBtn('\u25BC', 'Minimize');
    var closeBtn = mkBtn('\u2715', 'Close');
    btnContainer.appendChild(newConvBtn);
    btnContainer.appendChild(reconnectBtn);
    btnContainer.appendChild(detachBtn);
    btnContainer.appendChild(minimizeBtn);
    btnContainer.appendChild(closeBtn);

    header.appendChild(titleLeft);
    header.appendChild(btnContainer);

    var termContainer = document.createElement('div');
    termContainer.id = provider + '-term-container';
    termContainer.style.cssText = 'flex:1;overflow:hidden;';

    // Resize handle (top edge of panel)
    var resizeHandle = document.createElement('div');
    resizeHandle.style.cssText =
        'height:4px;cursor:ns-resize;background:transparent;flex-shrink:0;';
    resizeHandle.onmouseenter = function() { resizeHandle.style.background = '#6c5ce7'; };
    resizeHandle.onmouseleave = function() { if (!resizing) resizeHandle.style.background = 'transparent'; };

    panel.appendChild(resizeHandle);
    panel.appendChild(header);
    panel.appendChild(termContainer);
    mainArea.appendChild(panel);

    var toggleBtn = document.getElementById(provider + '-terminal-toggle') || document.createElement('div');
    toggleBtn.id = provider + '-terminal-toggle';
    toggleBtn.textContent = '>';
    toggleBtn.title = label + ' Terminal (Ctrl+`)';
    toggleBtn.style.cssText =
        'position:fixed;bottom:8px;right:12px;width:32px;height:32px;' +
        'background:#6c5ce7;color:white;border-radius:50%;' +
        'display:flex;align-items:center;justify-content:center;' +
        'cursor:pointer;z-index:999998;font-size:16px;font-weight:bold;' +
        'box-shadow:0 2px 8px rgba(0,0,0,0.3);user-select:none;font-family:monospace;';
    document.body.appendChild(toggleBtn);

    var isOpen = false;
    var panelHeight = parseInt(localStorage.getItem('codex-terminal-height') || localStorage.getItem('claude-terminal-height')) || 350;
    var slots = {};
    var current = null;

    function sendInput(slot, data) {
        if (slot && slot.ws && slot.ws.readyState === 1) {
            slot.ws.send(JSON.stringify({ type: 'input', data: data }));
        }
    }

    function sendAltUp() {
        sendInput(current, '\x1b[1;3A');
    }

    function focusTerminal() {
        if (!current || activeProvider !== provider) return;
        if (current.term) current.term.focus();
        else if (current.startButton) current.startButton.focus();
    }

    function setStatus(slot, color) {
        slot.status = color;
        if (slot === current) statusDot.style.background = color;
        refreshDetachButton();
    }

    function slotFor(key, conversation) {
        var slot = slots[key];
        if (!slot) {
            slot = slots[key] = {
                key: key, conversationId: conversation ? conversation.conversationId : null,
                container: document.createElement('div'), term: null, fitAddon: null, ws: null, startButton: null,
                lookedUpAt: null, location: null, detaching: false, detachFailure: null, detached: false, releaseError: null,
                evicted: false, lastCols: 0, lastRows: 0, lastOutput: 0, shownAt: 0, status: STATUS_DISCONNECTED,
            };
            slot.container.style.cssText = 'height:100%;display:none;';
            termContainer.appendChild(slot.container);
        }
        return slot;
    }

    function showSlot(slot) {
        if (current !== slot) {
            if (current) current.container.style.display = 'none';
            current = slot;
            slot.container.style.display = 'block';
            statusDot.style.background = slot.status;
            if (threaded && !slot.term && !slot.startButton) renderPlaceholder(slot);
            if (threaded && !slot.term) lookUpSession(slot);
            fitTerminal();
            refreshCloseButton();
            refreshDetachButton();
            refreshSwitchButtons();
        }
        slot.shownAt = Date.now();
        return slot;
    }

    function validLocation(location) {
        function hostList(value) {
            return Array.isArray(value) && value.every(function(host) { return typeof host === 'string' && host.length > 0; });
        }
        return Boolean(location) && typeof location.here === 'boolean' && hostList(location.elsewhere) && hostList(location.unreachable);
    }

    function lookUpSession(slot) {
        if (!slot.conversationId || (slot.lookedUpAt !== null && Date.now() - slot.lookedUpAt < SESSION_LOOKUP_MS)) return;
        var lookedUpAt = slot.lookedUpAt = Date.now();
        var socket;
        try { socket = new WebSocket(SESSION_LOOKUP_HOST); }
        catch (ex) { return; }
        socket.onopen = function() {
            socket.send(JSON.stringify({provider: provider, conversation: slot.conversationId}));
        };
        socket.onmessage = function(event) {
            var location;
            try { location = JSON.parse(event.data); }
            catch (ex) { return; }
            if (slot.lookedUpAt !== lookedUpAt || !validLocation(location)) return;
            slot.location = location;
            if (!slot.startButton) return;
            var focused = document.activeElement === slot.startButton;
            renderPlaceholder(slot);
            if (focused) slot.startButton.focus();
        };
    }

    function placeholderText(slot, here, elsewhere) {
        if (slot.detached) {
            var detachedText = 'The ' + label + ' session ' + (slot.conversationId ? 'of this thread ' : '') + 'continues in its own window';
            return slot.releaseError ? detachedText + ', but this thread still refers to it: ' + slot.releaseError : detachedText;
        }
        if (!slot.conversationId) return 'No Teams conversation is displayed';
        if (slot.evicted) return 'The ' + label + ' session of this thread was closed to limit memory use';
        if (here) return 'The ' + label + ' session of this thread is not running';
        if (elsewhere.length) return 'The ' + label + ' session of this thread is on ' + elsewhere.join(', ');
        var everywhere = slot.location && !slot.location.unreachable.length;
        return 'No ' + label + ' session for this thread' + (everywhere ? '' : ' on this machine');
    }

    function renderPlaceholder(slot) {
        slot.container.textContent = '';
        var here = !slot.detached && (startedHere(storageKey, slot.key) || Boolean(slot.location && slot.location.here));
        var elsewhere = !here && !slot.detached && slot.location ? slot.location.elsewhere : [];
        var stored = here || elsewhere.length > 0;
        var box = document.createElement('div');
        box.style.cssText =
            'height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;' +
            'background:#1e1e2e;color:#cdd6f4;font-size:13px;font-family:"Cascadia Code","Fira Code",Consolas,monospace;';
        var text = document.createElement('div');
        text.textContent = placeholderText(slot, here, elsewhere);
        var start = document.createElement('button');
        start.type = 'button';
        start.textContent = stored ? 'Resume' : 'Start';
        var place = slot.conversationId ? 'this thread' : 'this window';
        if (elsewhere.length) start.title = 'Continue here the ' + label + ' session of this thread from ' + elsewhere.join(', ');
        else if (slot.detached) start.title = 'Start a new ' + label + ' session for ' + place;
        else start.title = start.textContent + ' the ' + label + ' session of ' + place;
        start.style.cssText =
            'background:#2d2b55;border:1px solid #6c5ce7;color:#e2e0f0;cursor:pointer;border-radius:3px;padding:4px 14px;font:inherit;';
        start.onclick = function(e) {
            e.stopPropagation();
            connectShell(slot, slot.detached);
        };
        box.appendChild(text);
        box.appendChild(start);
        slot.container.appendChild(box);
        slot.startButton = start;
    }

    function closeSlot(slot) {
        slot.detaching = false;
        slot.detachFailure = null;
        if (slot.ws) { slot.ws.onopen = slot.ws.onmessage = slot.ws.onclose = slot.ws.onerror = null; slot.ws.close(); }
        if (slot.term) slot.term.dispose();
        slot.ws = slot.term = slot.fitAddon = slot.startButton = null;
        setStatus(slot, STATUS_DISCONNECTED);
        setSessionState(provider, slot.conversationId, null);
        refreshCloseButton();
    }

    function liveSession(slot) {
        return slot.ws && slot.ws.readyState <= 1;
    }

    function releaseIdleSessions(starting) {
        var now = Date.now();
        var live = Object.keys(slots).map(function(key) { return slots[key]; })
            .filter(function(slot) { return slot !== starting && liveSession(slot); });
        var idle = live.filter(function(slot) { return slot !== current && !slot.detaching && now - slot.lastOutput >= IDLE_SESSION_MS; })
            .sort(function(first, second) { return first.shownAt - second.shownAt; });
        for (var count = live.length; count >= MAX_LIVE_SESSIONS && idle.length; count--) {
            var slot = idle.shift();
            closeSlot(slot);
            slot.evicted = true;
            renderPlaceholder(slot);
        }
    }

    function followConversation() {
        var conversation = displayedConversation();
        if (conversation && conversation.conversationId) showSlot(slotFor(conversation.conversationId, conversation));
        else if (!current) showSlot(slotFor(GENERAL_SLOT, null));
    }

    function scrollChatToBottom() {
        setTimeout(function() {
            if (!mainArea || activeProvider !== provider) return;
            mainArea.querySelectorAll('*').forEach(function(el) {
                var s = getComputedStyle(el);
                if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 200 && !el.closest('[id$="-terminal-panel"]')) {
                    el.scrollTop = el.scrollHeight;
                }
            });
        }, 350);
    }

    var fitTimer = null;
    function fitTerminal() {
        var slot = current;
        if (slot && slot.fitAddon && slot.term && activeProvider === provider) {
            try {
                slot.fitAddon.fit();
                if (slot.ws && slot.ws.readyState === 1 && (slot.term.cols !== slot.lastCols || slot.term.rows !== slot.lastRows)) {
                    slot.lastCols = slot.term.cols;
                    slot.lastRows = slot.term.rows;
                    slot.ws.send(JSON.stringify({ type: 'resize', cols: slot.term.cols, rows: slot.term.rows }));
                }
            } catch(e) {}
        }
    }
    function scheduleFit() {
        if (fitTimer) clearTimeout(fitTimer);
        fitTimer = setTimeout(function() {
            fitTimer = null;
            if (!resizing) fitTerminal();
        }, 120);
    }

    function togglePanel() {
        isOpen = !isOpen;
        panel.style.height = isOpen ? panelHeight + 'px' : '0';
        toggleBtn.style.display = isOpen ? 'none' : 'flex';
        if (isOpen) {
            scrollChatToBottom();
            setTimeout(function() { fitTerminal(); focusTerminal(); }, 400);
        }
    }

    toggleBtn.onclick = togglePanel;
    header.ondblclick = togglePanel;
    minimizeBtn.onclick = function(e) { e.stopPropagation(); togglePanel(); };
    var closeArmedSlot = null;
    var closeArmTimer = null;

    function disarmClose() {
        if (closeArmTimer) clearTimeout(closeArmTimer);
        closeArmedSlot = closeArmTimer = null;
        closeBtn.textContent = '\u2715';
        closeBtn.style.color = BUTTON_COLOR;
    }

    function setEnabled(button, enabled) {
        setClickable(button, enabled);
        setDimmed(button, !enabled);
    }

    function setClickable(button, clickable) {
        button.disabled = !clickable;
        button.style.cursor = clickable ? 'pointer' : 'default';
    }

    function setDimmed(button, dimmed) {
        button.style.opacity = dimmed ? '0.4' : '';
    }

    function refreshCloseButton() {
        var disabled = (threaded && !(current && current.term)) || Boolean(current && current.detaching);
        if (closeArmedSlot && (disabled || closeArmedSlot !== current)) disarmClose();
        setEnabled(closeBtn, !disabled);
    }

    function refreshDetachButton() {
        var detaching = Boolean(current && current.detaching);
        var failure = current && current.detachFailure;
        detachBtn.textContent = failure ? '\u2197 Detach failed: ' + failure.reason : '\u2197';
        detachBtn.style.color = failure ? '#f38ba8' : BUTTON_COLOR;
        setClickable(detachBtn, Boolean(current && current.ws && current.ws.readyState === 1) && !detaching);
        setDimmed(detachBtn, detaching);
        setEnabled(newConvBtn, !detaching);
        setEnabled(reconnectBtn, !detaching);
    }

    function detachSession(slot) {
        slot.detaching = true;
        slot.detachFailure = null;
        refreshDetachButton();
        refreshCloseButton();
        slot.ws.send(JSON.stringify({
            type: 'detach', release: threaded ? {provider: provider, conversation: slot.conversationId} : null,
        }));
    }

    function finishDetach(slot, releaseError) {
        closeSlot(slot);
        if (threaded) forgetStart(storageKey, slot.key);
        slot.detached = true;
        slot.releaseError = typeof releaseError === 'string' ? releaseError : null;
        slot.location = slot.lookedUpAt = null;
        renderPlaceholder(slot);
    }

    function failDetach(slot, reason) {
        var failure = {reason: typeof reason === 'string' ? reason : 'unknown error'};
        slot.detaching = false;
        slot.detachFailure = failure;
        refreshDetachButton();
        refreshCloseButton();
        setTimeout(function() {
            if (slot.detachFailure !== failure) return;
            slot.detachFailure = null;
            refreshDetachButton();
        }, DETACH_FAILURE_MS);
    }

    function closeCurrentSession() {
        if (threaded) {
            closeSlot(current);
            renderPlaceholder(current);
            return;
        }
        panel.remove();
        toggleBtn.onclick = function() { activate(provider, true); };
        toggleBtn.style.display = 'flex';
        closeSlot(current);
    }

    closeBtn.ondblclick = function(e) { e.stopPropagation(); };
    closeBtn.onclick = function(e) {
        e.stopPropagation();
        if (closeArmedSlot) {
            if (e.detail > 1) return;
            disarmClose();
            closeCurrentSession();
            return;
        }
        closeArmedSlot = current;
        closeBtn.textContent = 'Close this session? \u2715';
        closeBtn.style.color = '#f38ba8';
        closeArmTimer = setTimeout(disarmClose, 3000);
    };

    var resizing = false;
    resizeHandle.onmousedown = function(e) {
        e.preventDefault();
        resizing = true;
        resizeHandle.style.background = '#6c5ce7';
        panel.style.transition = 'none';
        var startY = e.clientY;
        var startH = panel.offsetHeight;
        function onMove(ev) {
            if (!resizing) return;
            var newH = Math.max(120, startH + (startY - ev.clientY));
            panel.style.height = newH + 'px';
            panelHeight = newH;
        }
        function onUp() {
            resizing = false;
            resizeHandle.style.background = 'transparent';
            panel.style.transition = 'height 0.3s ease';
            localStorage.setItem('codex-terminal-height', panelHeight);
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            fitTerminal();
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    var resizeObserver = new ResizeObserver(function() { scheduleFit(); });
    resizeObserver.observe(termContainer);

    function launchCommand(slot, newConversation) {
        var pathSetup = 'export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/$(ls $HOME/.nvm/versions/node/ 2>/dev/null | tail -1)/bin:$PATH" 2>/dev/null';
        var launcher = provider === 'claude' ? '/tmp/teams-claude-agent' : '/tmp/teams-codex';
        var bashrc = '/tmp/teams-' + provider + '-bashrc';
        var cdCmd, agentCmd;
        if (threaded) {
            var earlier = provider === 'claude' ? earlierSessionId(storageKey, slot.key) : null;
            rememberStart(storageKey, slot.key);
            cdCmd = 'cd ' + shellQuote('__USER_HOME__');
            agentCmd = 'python3 ' + shellQuote(THREAD_SESSION_LAUNCHER) + ' ' + provider;
            if (earlier) agentCmd += ' --earlier-session ' + earlier;
            if (slot.conversationId) {
                cdCmd = 'export ' + CONVERSATION_VARIABLE + '=' + shellQuote(slot.conversationId) + '; ' + cdCmd;
                agentCmd += ' --conversation ' + shellQuote(slot.conversationId);
            }
            if (newConversation) agentCmd += ' --new';
        } else {
            var cwdFile = '/tmp/teams-' + provider + '-cwd';
            cdCmd = newConversation
                ? 'cd ' + shellQuote('__USER_HOME__')
                : 'cd "$(cat ' + cwdFile + ' 2>/dev/null)" 2>/dev/null || cd ' + shellQuote('__USER_HOME__');
            var resumeArgs = provider === 'claude' ? ' --continue' : ' resume --last';
            agentCmd = newConversation ? launcher : '(' + launcher + resumeArgs + ' || ' + launcher + ')';
        }
        return pathSetup + '; ' + cdCmd + ' && ' + agentCmd + '; exec bash --rcfile ' + bashrc;
    }

    function connectShell(slot, newConversation) {
        if (threaded && !liveSession(slot)) releaseIdleSessions(slot);
        closeSlot(slot);
        slot.container.textContent = '';
        slot.evicted = false;
        slot.detached = false;
        slot.releaseError = null;
        slot.lastCols = slot.lastRows = 0;
        slot.lastOutput = Date.now();
        setStatus(slot, STATUS_CONNECTING);

        var term = slot.term = new window.Terminal({
            theme: {
                background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc',
                selectionBackground: '#585b7066',
                black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af',
                blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
                brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af',
                brightBlue: '#89b4fa', brightMagenta: '#f5c2e7', brightCyan: '#94e2d5', brightWhite: '#a6adc8'
            },
            fontFamily: '"Cascadia Code", "Fira Code", Consolas, monospace',
            fontSize: 13, cursorBlink: true, scrollback: 5000, convertEol: false,
            linkHandler: {activate: openLink}
        });

        slot.fitAddon = new window.FitAddon.FitAddon();
        term.loadAddon(slot.fitAddon);
        var webLinksAddon = new window.WebLinksAddon.WebLinksAddon(openLink);
        term.loadAddon(webLinksAddon);
        term.open(slot.container);
        fitTerminal();
        refreshCloseButton();
        function followActivity(state) {
            if (slot.term === term && state !== undefined) setSessionState(provider, slot.conversationId, state);
        }
        if (provider === 'claude') term.onTitleChange(function(title) { followActivity(claudeTitleState(title)); });
        else term.parser.registerOscHandler(CODEX_STATE_OSC, function(data) { followActivity(codexOscState(data)); return true; });

        var ws;
        try { ws = slot.ws = new WebSocket(TERMINAL_HOST); }
        catch(e) {
            setStatus(slot, STATUS_DISCONNECTED);
            term.write('\x1b[31mConnection failed: ' + e.message + '\x1b[0m\r\n');
            return;
        }

        ws.onopen = function() {
            setStatus(slot, STATUS_CONNECTED);
            setSessionState(provider, slot.conversationId, SESSION_LIVE);
            fitTerminal();
            if (isOpen && slot === current) scrollChatToBottom();
            ws.send(JSON.stringify({
                type: 'init',
                projectPath: '__USER_HOME__',
                sessionId: 'teams-terminal-' + provider + '-' + Date.now(),
                hasSession: false,
                provider: 'plain-shell',
                cols: term.cols, rows: term.rows,
                initialCommand: launchCommand(slot, newConversation),
                isPlainShell: true, skipPermissions: false
            }));
        };

        ws.onmessage = function(event) {
            var msg;
            try { msg = JSON.parse(event.data); } catch (ex) { return; }
            if (msg.type === 'output' && msg.data) {
                term.write(msg.data);
                slot.lastOutput = Date.now();
            } else if (msg.type === 'detached') {
                finishDetach(slot, msg.releaseError);
            } else if (msg.type === 'detach-failed') {
                failDetach(slot, msg.reason);
            }
        };

        ws.onclose = function() {
            slot.detaching = false;
            refreshCloseButton();
            setStatus(slot, STATUS_DISCONNECTED);
            setSessionState(provider, slot.conversationId, null);
            term.write('\r\n\x1b[31m[Disconnected]\x1b[0m\r\n');
        };
        ws.onerror = function() {
            setStatus(slot, STATUS_DISCONNECTED);
            setSessionState(provider, slot.conversationId, null);
        };

        // Intercept Ctrl+V to check clipboard for images
        term.attachCustomKeyEventHandler(function(e) {
            if (e.key === 'ArrowUp' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') sendAltUp();
                return false;
            }
            if (e.type === 'keydown' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
                e.preventDefault();
                e.stopPropagation();
                checkClipboardForImage();
                return false;
            }
            // Prevent Tab from leaving the terminal
            if (e.key === 'Tab') {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'keydown') sendInput(slot, '\t');
                // Force focus back to terminal after a tick (Teams steals it)
                setTimeout(focusTerminal, 0);
                setTimeout(focusTerminal, 50);
                return false;
            }
            return true;
        });

        term.onData(function(data) {
            sendInput(slot, data);
        });
    }

    reconnectBtn.onclick = function(e) { e.stopPropagation(); if (current) connectShell(current, false); };
    newConvBtn.onclick = function(e) { e.stopPropagation(); if (current) connectShell(current, true); };
    detachBtn.onclick = function(e) {
        e.stopPropagation();
        if (current && current.ws && current.ws.readyState === 1 && !current.detaching) detachSession(current);
    };
    detachBtn.ondblclick = function(e) { e.stopPropagation(); };

    // Image paste: decode and write to disk via temp shell, then send path to Codex
    function saveImageAndSendPath(blob) {
        var target = current;
        var reader = new FileReader();
        reader.onload = function() {
            var base64 = reader.result.split(',')[1];
            var filename = '/tmp/codex-paste-' + Date.now() + '.png';
            var tempWs = new WebSocket(TERMINAL_HOST);
            var done = false;
            tempWs.onmessage = function(event) {
                try {
                    var msg = JSON.parse(event.data);
                    if (msg.type === 'output' && msg.data && msg.data.indexOf('IMG_SAVED') !== -1 && !done) {
                        done = true;
                        tempWs.send(JSON.stringify({ type: 'input', data: 'exit\n' }));
                        setTimeout(function() { tempWs.close(); }, 200);
                        // Insert image path at Codex's prompt
                        sendInput(target, filename + ' ');
                    }
                } catch(ex) {}
            };
            tempWs.onopen = function() {
                tempWs.send(JSON.stringify({
                    type: 'init', projectPath: '__USER_HOME__',
                    sessionId: 'img-upload-' + Date.now(), hasSession: false,
                    provider: 'plain-shell', cols: 200, rows: 10,
                    initialCommand: 'bash', isPlainShell: true, skipPermissions: false
                }));
                setTimeout(function() {
                    // Write base64 to a temp file in chunks, then decode to PNG
                    var b64file = filename + '.b64';
                    var chunkSize = 4000;
                    // Truncate file first
                    tempWs.send(JSON.stringify({ type: 'input', data: '> ' + b64file + '\n' }));
                    // Append chunks using printf (no echo to avoid interpretation)
                    for (var i = 0; i < base64.length; i += chunkSize) {
                        var chunk = base64.slice(i, i + chunkSize);
                        tempWs.send(JSON.stringify({ type: 'input', data: 'printf "%s" "' + chunk + '" >> ' + b64file + '\n' }));
                    }
                    // Decode and cleanup
                    tempWs.send(JSON.stringify({ type: 'input', data: 'base64 -d < ' + b64file + ' > ' + filename + ' && rm ' + b64file + ' && echo IMG_SAVED\n' }));
                    // Timeout fallback
                    setTimeout(function() {
                        if (!done) {
                            tempWs.close();
                            sendInput(target, filename + ' ');
                        }
                    }, 10000);
                }, 1500);
            };
        };
        reader.readAsDataURL(blob);
    }

    // Image paste: use clipboard API on Ctrl+V when terminal is focused
    function checkClipboardForImage() {
        var target = current;
        if (!navigator.clipboard || !navigator.clipboard.read) {
            if (target && target.term) target.term.write('\r\n\x1b[31m[Clipboard API not available]\x1b[0m\r\n');
            return;
        }
        navigator.clipboard.read().then(function(clipboardItems) {
            for (var ci = 0; ci < clipboardItems.length; ci++) {
                var types = clipboardItems[ci].types;
                for (var ti = 0; ti < types.length; ti++) {
                    if (types[ti].indexOf('image') !== -1) {
                        clipboardItems[ci].getType(types[ti]).then(function(blob) {
                            saveImageAndSendPath(blob);
                        });
                        return;
                    }
                }
            }
            // No image found, let normal paste through
            navigator.clipboard.readText().then(function(text) {
                if (text) sendInput(target, text);
            });
        }).catch(function(err) {
            // Fallback to text paste
            navigator.clipboard.readText().then(function(text) {
                if (text) sendInput(target, text);
            }).catch(function() {});
        });
    }

    registerPanel(provider, panel, toggleBtn, function() {
        if (!isOpen) togglePanel();
        else { fitTerminal(); focusTerminal(); }
    }, threaded ? followConversation : null, function() { return current ? current.conversationId : null; });
    if (threaded) {
        followConversation();
        setInterval(function() {
            if (activeProvider === provider && panel.isConnected) followConversation();
        }, CONVERSATION_POLL_MS);
    } else {
        connectShell(showSlot(slotFor(GENERAL_SLOT, null)), true);
    }
}
    window.__teamsAssistantTerminals = {activate: activate};
    var existing = document.getElementById('codex-terminal-panel');
    if (existing) {
        var existingToggle = document.getElementById('codex-terminal-toggle');
        registerPanel('codex', existing, existingToggle, function() {
            if (parseInt(existing.style.height) === 0) existingToggle.click();
            else {
                var input = existing.querySelector('textarea');
                if (input) input.focus();
            }
        });
    } else {
        activate(localStorage.getItem(STORAGE_KEY) === 'claude' ? 'claude' : 'codex', false);
    }
})();
