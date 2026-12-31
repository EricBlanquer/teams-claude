const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(`${__dirname}/terminal.js`, 'utf8');

const CHAT_A = {kind: 'chat', conversationId: '19:alice@unq.gbl.spaces', threadType: 'OneOnOneChat', title: 'Alice'};
const CHAT_B = {kind: 'chat', conversationId: "19:o'brien@thread.v2", threadType: 'GroupChat', title: 'Projet'};
const START_TIME = 1_800_000_000_000;
const PULSE_RULE = '@media (prefers-reduced-motion:no-preference){@keyframes teams-assistant-session-pulse{50%{opacity:0.35;transform:scale(0.75);}}}';
const WORKING_STYLE = 'background:#3b82f6;animation:teams-assistant-session-pulse 1.6s ease-in-out infinite;';

function threadLaunch(provider, conversation, extra = '') {
    const quoted = value => `'${value.replace(/'/g, "'\\''")}'`;
    const environment = conversation ? `export TEAMS_CONVERSATION_ID=${quoted(conversation)}; ` : '';
    const argument = conversation ? ` --conversation ${quoted(conversation)}` : '';
    return `${environment}cd '__USER_HOME__' && python3 '__TEAMS_DIR__/thread_session.py' ${provider}${argument}${extra}; ` +
        `exec bash --rcfile /tmp/teams-${provider}-bashrc`;
}

function environment(savedProvider, legacy = false, {threadSessions = false, displayed = null, storedSessions = null} = {}) {
    const elements = [];
    const sockets = [];
    const lookups = [];
    const terminals = [];
    const openedLinks = [];
    const listeners = {};
    const intervals = [];
    const timers = [];
    const clock = {now: START_TIME};
    const page = {displayed};
    const storage = new Map([['teams-terminal-provider', savedProvider]]);
    Object.entries(storedSessions || {}).forEach(([provider, sessions]) => storage.set(`teams-${provider}-thread-sessions`, JSON.stringify(sessions)));
    function detach(node) {
        node.isConnected = false;
        node.children.forEach(detach);
    }
    function declarations() {
        return {
            set cssText(text) {
                Object.keys(this).filter(name => name !== 'cssText').forEach(name => delete this[name]);
                text.split(';').map(item => item.split(':')).filter(parts => parts.length > 1).forEach(([name, ...value]) => {
                    this[name.trim().replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value.join(':').trim();
                });
            },
        };
    }
    function element(tag = 'div') {
        const node = {
            tag, children: [], style: declarations(), dataset: {}, isConnected: true,
            get textContent() { return this.text ?? ''; },
            set textContent(value) { this.text = value; this.children.forEach(detach); this.children = []; },
            focus() { this.focused = true; },
            appendChild(child) { this.children.push(child); return child; },
            prepend(child) { this.children.unshift(child); },
            get lastElementChild() { return this.children.at(-1); },
            setAttribute(key, value) { this[key] = value; },
            querySelectorAll() { return []; },
            querySelector() { return null; },
            remove() { detach(this); },
            click() { if (!this.disabled) this.onclick?.({ stopPropagation() {} }); },
        };
        elements.push(node);
        return node;
    }
    const main = element();
    const document = {
        body: element(), head: element(), createElement: element,
        querySelector: () => main,
        querySelectorAll: () => [],
        getElementById: id => elements.find(node => node.id === id && node.isConnected),
        addEventListener() {}, removeEventListener() {},
    };
    if (legacy) {
        const panel = element();
        panel.id = 'codex-terminal-panel';
        panel.style.height = '350px';
        panel.appendChild(element());
        const header = panel.appendChild(element());
        header.appendChild(element());
        header.appendChild(element());
        const toggle = element();
        toggle.id = 'codex-terminal-toggle';
        toggle.onclick = () => { toggle.clicked = true; };
    }
    class Terminal {
        constructor(options) {
            this.options = options; this.addons = []; this.cols = 80; this.rows = 24; this.output = ''; this.oscHandlers = {};
            this.parser = {registerOscHandler: (ident, handler) => { this.oscHandlers[ident] = handler; return {dispose() {}}; }};
            terminals.push(this);
        }
        loadAddon(addon) { this.addons.push(addon); }
        open(container) { this.container = container; }
        focus() { this.focused = true; }
        dispose() { this.disposed = true; }
        write(text) { this.output += text; }
        attachCustomKeyEventHandler(handler) { this.keyHandler = handler; }
        onData(handler) { this.input = handler; }
        onTitleChange(handler) { this.titleHandler = handler; }
    }
    class WebSocket {
        constructor(url) { this.url = url; this.readyState = 0; this.sent = []; (url.endsWith('/thread-session') ? lookups : sockets).push(this); }
        open() { this.readyState = 1; this.onopen(); }
        send(message) { this.sent.push(JSON.parse(message)); }
        close() { this.readyState = 3; this.closed = true; }
    }
    const context = {
        document, console, Terminal, WebSocket,
        FitAddon: { FitAddon: class { fit() {} } },
        WebLinksAddon: { WebLinksAddon: class { constructor(handler) { this.activate = handler; } } },
        ResizeObserver: class { observe() {} },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        addEventListener: (name, handler) => { listeners[name] = handler; },
        setTimeout: (handler, delay) => timers.push({handler, delay, cleared: false}),
        clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; },
        setInterval: (handler, delay) => intervals.push({handler, delay, cleared: false}),
        clearInterval: id => { intervals[id - 1].cleared = true; },
        Date: {now: () => clock.now},
        __teamsAssistantDisplayedConversation: () => {
            if (!page.displayed) throw new Error('No Teams conversation with a compose box is displayed');
            return page.displayed;
        },
        open: (...args) => { openedLinks.push(args); },
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(source.replace("'__THREAD_SESSIONS__'", threadSessions ? "'1'" : "'0'"), context);
    const tick = () => intervals.filter(interval => !interval.cleared).forEach(interval => interval.handler());
    const button = text => elements.find(node => node.tag === 'button' && node.textContent === text && node.isConnected);
    const title = () => document.getElementById('claude-terminal-panel').children[1].children[0].children[0].textContent;
    const visibleSlots = (provider = 'claude') => document.getElementById(`${provider}-term-container`).children
        .filter(child => child.style.display === 'block');
    const placeholder = (provider = 'claude') => visibleSlots(provider)[0].children[0].children[0].textContent;
    const init = socket => socket.sent.find(message => message.type === 'init');
    const sessions = (provider = 'claude') => JSON.parse(storage.get(`teams-${provider}-thread-sessions`) || '{}');
    const flush = () => timers.filter(timer => !timer.cleared).forEach(timer => { timer.cleared = true; timer.handler(); });
    const indicatorStyle = () => document.getElementById('teams-assistant-session-indicators');
    const indicators = () => Object.fromEntries((indicatorStyle()?.textContent || '').split('\n').filter(rule => rule && rule !== PULSE_RULE).map(rule => {
        const [, id, declarations] = /^\[id="time-chat-list-item_(.*)"\]::before\{(.*)\}$/.exec(rule);
        return [id, declarations.includes('background:') ? 'working' : 'live'];
    }));
    const answer = (socket, location) => {
        socket.open();
        socket.onmessage({data: typeof location === 'string' ? location : JSON.stringify(location)});
    };
    return {
        context, elements, sockets, lookups, terminals, openedLinks, storage, listeners, document, intervals, clock, page,
        tick, button, title, visibleSlots, placeholder, init, sessions, flush, indicatorStyle, indicators, answer,
    };
}

test('both assistants send simple and Ctrl-clicked links to the local browser opener', () => {
    const env = environment();
    env.context.__teamsAssistantTerminals.activate('claude', false);
    for (const terminal of env.terminals) {
        const firstLinkSocket = env.sockets.length;
        const handler = terminal.options.linkHandler;
        assert.equal(typeof handler?.activate, 'function');
        assert.notEqual(handler.allowNonHttpProtocols, true);
        for (const ctrlKey of [false, true]) {
            handler.activate({ctrlKey}, 'https://help.webex.com/article/5mgmmb');
            env.sockets.at(-1).open();
            terminal.addons[1].activate({ctrlKey}, 'http://example.com/');
            env.sockets.at(-1).open();
        }
        const linkSockets = env.sockets.slice(firstLinkSocket);
        assert.ok(linkSockets.every(socket => socket.url === 'ws://localhost:__TERMINAL_PORT__/open-url'));
        assert.deepEqual(linkSockets.flatMap(socket => socket.sent), [
            {url: 'https://help.webex.com/article/5mgmmb'},
            {url: 'http://example.com/'},
            {url: 'https://help.webex.com/article/5mgmmb'},
            {url: 'http://example.com/'},
        ]);
    }
    assert.deepEqual(env.openedLinks, []);
});

test('switching retains both terminals, output and input routing', () => {
    const env = environment();
    env.sockets[0].open();
    const original = env.terminals[0];
    original.input('unfinished prompt');
    env.context.__teamsAssistantTerminals.activate('claude', true);
    env.sockets[1].open();
    const init = env.sockets[1].sent.find(message => message.type === 'init');
    assert.match(init.initialCommand, /teams-claude-agent/);
    assert.match(init.initialCommand, /cd '__USER_HOME__'/);
    assert.equal(init.projectPath, '__USER_HOME__');
    assert.doesNotMatch(init.initialCommand, /resume --last/);
    assert.match(init.sessionId, /teams-terminal-claude-/);
    env.sockets[0].onmessage({ data: JSON.stringify({ type: 'output', data: 'background result' }) });
    assert.equal(original.output, 'background result');
    env.terminals[1].input('Claude input');
    assert.equal(env.sockets[1].sent.at(-1).data, 'Claude input');
    assert.equal(env.sockets[0].sent.at(-1).data, 'unfinished prompt');
    env.context.__teamsAssistantTerminals.activate('codex', true);
    assert.equal(env.sockets.length, 2);
    assert.ok(env.sockets.every(socket => !socket.closed));
    assert.ok(env.terminals.every(terminal => !terminal.disposed));
    assert.equal(env.storage.get('teams-terminal-provider'), 'codex');
    assert.equal(env.document.getElementById('claude-terminal-panel').style.display, 'none');
});

test('reconnect and new conversation apply only to the selected assistant', () => {
    const env = environment('claude');
    env.sockets[0].open();
    env.elements.find(node => node.title === 'Reconnect').click();
    env.sockets[1].open();
    const reconnect = env.sockets[1].sent.find(message => message.type === 'init');
    assert.match(reconnect.initialCommand, /teams-claude-agent --continue/);
    assert.match(reconnect.initialCommand, /cat \/tmp\/teams-claude-cwd/);
    env.elements.find(node => node.title === 'New conversation').click();
    env.sockets[2].open();
    const fresh = env.sockets[2].sent.find(message => message.type === 'init');
    assert.doesNotMatch(fresh.initialCommand, /--continue/);
    assert.match(fresh.initialCommand, /cd '__USER_HOME__'/);
    assert.equal(env.sockets[0].onmessage, null);
    assert.equal(env.sockets[1].onclose, null);
});

test('live installation preserves the existing Codex terminal without opening a socket', () => {
    const env = environment(undefined, true);
    assert.equal(env.sockets.length, 0);
    const button = env.elements.find(node => node.dataset.assistantSwitch === 'claude');
    assert.equal(button.textContent, '⇄ Claude');
    assert.equal(button.title, 'Switch to Claude');
    assert.equal(env.document.getElementById('codex-terminal-panel').style.height, '350px');
    vm.runInContext(source, env.context);
    assert.equal(env.elements.filter(node => node.dataset.assistantSwitch).length, 1);
    button.click();
    assert.equal(env.sockets.length, 1);
    env.context.__teamsAssistantTerminals.activate('codex', true);
    assert.equal(env.sockets.length, 1);
});

test('the shortcut operates only on the visible assistant', () => {
    const env = environment(undefined, true);
    env.context.__teamsAssistantTerminals.activate('claude', true);
    let stopped = false;
    env.listeners.keydown({ key: '`', ctrlKey: true, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
    assert.ok(stopped);
    assert.equal(env.document.getElementById('claude-terminal-panel').style.height, '0');
    assert.equal(env.document.getElementById('codex-terminal-toggle').clicked, undefined);
});

test('closing one assistant keeps the other session reachable', () => {
    const env = environment(undefined, true);
    env.context.__teamsAssistantTerminals.activate('claude', true);
    const close = env.elements.find(node => node.title === 'Close');
    close.click();
    close.click();
    assert.equal(env.document.getElementById('claude-terminal-panel'), undefined);
    assert.equal(env.document.getElementById('codex-terminal-panel').style.display, 'flex');
    assert.equal(env.document.getElementById('claude-terminal-toggle').style.display, 'none');
    assert.ok(env.sockets[0].closed);
    assert.ok(env.terminals[0].disposed);
});

test('Codex Answer and Alt+Up keep sending the expected escape sequence', () => {
    const env = environment();
    env.sockets[0].open();
    env.elements.find(node => node.id === 'codex-terminal-answer').click();
    assert.equal(env.sockets[0].sent.at(-1).data, '\x1b[1;3A');
    env.terminals[0].keyHandler({ type: 'keydown', key: 'ArrowUp', altKey: true, preventDefault() {}, stopPropagation() {} });
    assert.equal(env.sockets[0].sent.at(-1).data, '\x1b[1;3A');
    env.context.__teamsAssistantTerminals.activate('claude', true);
    assert.equal(env.document.getElementById('claude-terminal-answer'), undefined);
});

test('Claude keeps one live session per Teams conversation and returns to it unchanged', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    assert.equal(env.sockets.length, 0);
    assert.equal(env.title(), 'Claude Terminal');
    assert.equal(env.visibleSlots().length, 1);
    assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    env.button('Start').click();
    env.sockets[0].open();
    assert.equal(env.init(env.sockets[0]).initialCommand.split('; ').slice(1).join('; '),
        threadLaunch('claude', CHAT_A.conversationId));
    env.terminals[0].input('unfinished for Alice');
    env.page.displayed = CHAT_B;
    env.tick();
    assert.equal(env.sockets.length, 1);
    assert.equal(env.terminals[0].container.style.display, 'none');
    assert.equal(env.visibleSlots().length, 1);
    assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    env.button('Start').click();
    env.sockets[1].open();
    assert.ok(env.init(env.sockets[1]).initialCommand.endsWith(threadLaunch('claude', CHAT_B.conversationId)));
    assert.match(env.init(env.sockets[1]).initialCommand, /--conversation '19:o'\\''brien@thread\.v2'; /);
    env.sockets[0].onmessage({data: JSON.stringify({type: 'output', data: 'Alice answer'})});
    assert.equal(env.terminals[0].output, 'Alice answer');
    assert.equal(env.terminals[1].output, '');
    env.page.displayed = CHAT_A;
    env.tick();
    assert.deepEqual(env.visibleSlots(), [env.terminals[0].container]);
    env.terminals[0].input(' then sent');
    assert.deepEqual(env.sockets[0].sent.filter(message => message.type === 'input').map(message => message.data),
        ['unfinished for Alice', ' then sent']);
    env.page.displayed = null;
    env.tick();
    assert.deepEqual(env.visibleSlots(), [env.terminals[0].container]);
    assert.equal(env.title(), 'Claude Terminal');
    assert.equal(env.sockets.length, 2);
    assert.ok(env.sockets.every(socket => !socket.closed));
    assert.ok(env.terminals.every(terminal => !terminal.disposed));
    assert.deepEqual(Object.keys(env.sessions()).sort(), [CHAT_A.conversationId, CHAT_B.conversationId].sort());
    assert.deepEqual(env.sessions()[CHAT_A.conversationId], {usedAt: START_TIME});
});

test('a conversation started here is resumed, replaced by a new session, then resumed again', () => {
    const env = environment('claude', false, {
        threadSessions: true, displayed: CHAT_A, storedSessions: {claude: {[CHAT_A.conversationId]: {usedAt: 1}}},
    });
    assert.equal(env.placeholder(), 'The Claude session of this thread is not running');
    env.button('Resume').click();
    env.sockets[0].open();
    assert.ok(env.init(env.sockets[0]).initialCommand.endsWith(threadLaunch('claude', CHAT_A.conversationId)));
    env.elements.find(node => node.title === 'New conversation').click();
    env.sockets[1].open();
    assert.ok(env.sockets[0].closed);
    assert.ok(env.terminals[0].disposed);
    assert.ok(env.init(env.sockets[1]).initialCommand.endsWith(threadLaunch('claude', CHAT_A.conversationId, ' --new')));
    env.elements.find(node => node.title === 'Reconnect').click();
    env.sockets[2].open();
    assert.ok(env.init(env.sockets[2]).initialCommand.endsWith(threadLaunch('claude', CHAT_A.conversationId)));
});

test('a Claude session id kept by an earlier version is handed over once, and only when it is a UUID', () => {
    const earlier = '11111111-2222-4333-8444-555555555555';
    const env = environment('claude', false, {
        threadSessions: true, displayed: CHAT_A,
        storedSessions: {claude: {
            [CHAT_A.conversationId]: {sessionId: earlier}, [CHAT_B.conversationId]: {sessionId: '$(touch /tmp/pwned)'},
        }},
    });
    env.button('Resume').click();
    env.sockets[0].open();
    const handedOver = threadLaunch('claude', CHAT_A.conversationId)
        .replace("/thread_session.py' claude", `/thread_session.py' claude --earlier-session ${earlier}`);
    assert.ok(env.init(env.sockets[0]).initialCommand.endsWith(handedOver));
    assert.deepEqual(env.sessions()[CHAT_A.conversationId], {usedAt: START_TIME});
    env.elements.find(node => node.title === 'Reconnect').click();
    env.sockets[1].open();
    assert.doesNotMatch(env.init(env.sockets[1]).initialCommand, /--earlier-session/);
    env.page.displayed = CHAT_B;
    env.tick();
    env.button('Resume').click();
    env.sockets[2].open();
    assert.doesNotMatch(env.init(env.sockets[2]).initialCommand, /pwned|--earlier-session/);
});

test('without a displayed conversation Claude offers a session that is not bound to a conversation', () => {
    const env = environment('claude', false, {threadSessions: true});
    assert.equal(env.title(), 'Claude Terminal');
    assert.equal(env.placeholder(), 'No Teams conversation is displayed');
    env.button('Start').click();
    env.sockets[0].open();
    assert.ok(env.init(env.sockets[0]).initialCommand.endsWith(threadLaunch('claude', null)));
    assert.doesNotMatch(env.init(env.sockets[0]).initialCommand, /TEAMS_CONVERSATION_ID|--conversation/);
    assert.deepEqual(env.sessions().general, {usedAt: START_TIME});
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(env.terminals[0].container.style.display, 'none');
    assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    assert.ok(!env.sockets[0].closed);
});

test('beyond the live session limit the least recently shown idle session is closed and stays resumable', () => {
    const conversations = Array.from({length: 9}, (_, index) => ({
        kind: 'chat', conversationId: `19:chat-${index}@thread.v2`, threadType: 'GroupChat', title: `Chat ${index}`,
    }));
    const env = environment('claude', false, {threadSessions: true, displayed: conversations[0]});
    conversations.slice(0, 8).forEach((conversation, index) => {
        env.page.displayed = conversation;
        env.tick();
        env.clock.now += 1000;
        env.button('Start').click();
        env.sockets[index].open();
    });
    env.flush();
    assert.equal(Object.keys(env.indicators()).length, 8);
    env.clock.now += 120_000;
    env.sockets[0].onmessage({data: JSON.stringify({type: 'output', data: 'still working'})});
    env.page.displayed = conversations[8];
    env.tick();
    env.button('Start').click();
    assert.ok(!env.sockets[0].closed);
    assert.ok(env.sockets[1].closed);
    assert.ok(env.terminals[1].disposed);
    assert.equal(env.sockets.filter(socket => socket.closed).length, 1);
    env.flush();
    assert.equal(env.indicators()[conversations[1].conversationId], undefined);
    assert.equal(env.indicators()[conversations[0].conversationId], 'live');
    env.page.displayed = conversations[1];
    env.tick();
    assert.equal(env.placeholder(), 'The Claude session of this thread was closed to limit memory use');
    env.button('Resume').click();
    env.sockets.at(-1).open();
    assert.ok(env.init(env.sockets.at(-1)).initialCommand.endsWith(threadLaunch('claude', conversations[1].conversationId)));
});

test('a thread whose session is on another machine offers to resume it here', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    assert.equal(env.lookups.length, 1);
    assert.equal(env.lookups[0].url, 'ws://localhost:__TERMINAL_PORT__/thread-session');
    env.answer(env.lookups[0], {here: false, elsewhere: ['eric'], unreachable: []});
    assert.deepEqual(env.lookups[0].sent, [{provider: 'claude', conversation: CHAT_A.conversationId}]);
    assert.equal(env.placeholder(), 'The Claude session of this thread is on eric');
    assert.equal(env.button('Resume').title, 'Continue here the Claude session of this thread from eric');
    assert.equal(env.sockets.length, 0);
    env.button('Resume').click();
    env.sockets[0].open();
    assert.equal(env.init(env.sockets[0]).initialCommand.split('; ').slice(1).join('; '),
        threadLaunch('claude', CHAT_A.conversationId));
    assert.deepEqual(Object.keys(env.sessions()), [CHAT_A.conversationId]);
});

test('the session lookup tells a thread without any session from one only checked on this machine', () => {
    const env = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    env.answer(env.lookups[0], {here: false, elsewhere: [], unreachable: []});
    assert.deepEqual(env.lookups[0].sent, [{provider: 'codex', conversation: CHAT_A.conversationId}]);
    assert.equal(env.placeholder('codex'), 'No Codex session for this thread');
    assert.ok(env.button('Start'));
    env.page.displayed = CHAT_B;
    env.tick();
    env.answer(env.lookups[1], {here: false, elsewhere: [], unreachable: ['eric']});
    assert.equal(env.placeholder('codex'), 'No Codex session for this thread on this machine');
    const recorded = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    recorded.answer(recorded.lookups[0], {here: true, elsewhere: ['eric'], unreachable: []});
    assert.equal(recorded.placeholder('codex'), 'The Codex session of this thread is not running');
    assert.equal(recorded.button('Resume').title, 'Resume the Codex session of this thread');
});

test('the session lookup runs at most once a minute per thread and ignores stale or invalid answers', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    const first = env.lookups[0];
    env.page.displayed = CHAT_B;
    env.tick();
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(env.lookups.length, 2);
    env.clock.now += 60000;
    env.page.displayed = CHAT_B;
    env.tick();
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(env.lookups.length, 4);
    env.answer(first, {here: false, elsewhere: ['eric'], unreachable: []});
    assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    for (const invalid of ['not JSON', 'null', {here: 'no', elsewhere: [], unreachable: []},
        {here: false, elsewhere: 'eric', unreachable: []}, {here: false, elsewhere: [''], unreachable: []},
        {here: false, elsewhere: [], unreachable: [1]}]) {
        env.answer(env.lookups[3], invalid);
        assert.equal(env.placeholder(), 'No Claude session for this thread on this machine');
    }
    env.lookups[3].onmessage({data: JSON.stringify({here: false, elsewhere: ['eric'], unreachable: []})});
    assert.equal(env.placeholder(), 'The Claude session of this thread is on eric');
});

test('a session started before the lookup answers stays displayed', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    env.answer(env.lookups[0], {here: false, elsewhere: ['eric'], unreachable: []});
    assert.deepEqual(env.visibleSlots(), [env.terminals[0].container]);
    assert.equal(env.button('Resume'), undefined);
});

test('no session lookup without a displayed conversation or with a single session per assistant', () => {
    const unbound = environment('claude', false, {threadSessions: true});
    assert.equal(unbound.placeholder(), 'No Teams conversation is displayed');
    const single = environment('claude', false, {displayed: CHAT_A});
    single.sockets[0].open();
    assert.deepEqual([unbound.lookups.length, single.lookups.length], [0, 0]);
});

test('each assistant follows conversations only while it is displayed', () => {
    const env = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    assert.equal(env.sockets.length, 0);
    assert.equal(env.placeholder('codex'), 'No Codex session for this thread on this machine');
    const codexAlice = env.visibleSlots('codex')[0];
    env.context.__teamsAssistantTerminals.activate('claude', false);
    const claudeAlice = env.visibleSlots()[0];
    env.page.displayed = CHAT_B;
    env.tick();
    assert.notEqual(env.visibleSlots()[0], claudeAlice);
    assert.deepEqual(env.visibleSlots('codex'), [codexAlice]);
    env.context.__teamsAssistantTerminals.activate('codex', false);
    assert.equal(env.visibleSlots('codex').length, 1);
    assert.notEqual(env.visibleSlots('codex')[0], codexAlice);
    assert.equal(env.sockets.length, 0);
});

test('a Codex conversation session is opened by the thread session launcher and offered for resumption', () => {
    const fresh = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    fresh.button('Start').click();
    fresh.sockets[0].open();
    assert.equal(fresh.init(fresh.sockets[0]).initialCommand.split('; ').slice(1).join('; '),
        threadLaunch('codex', CHAT_A.conversationId));
    assert.deepEqual(Object.keys(fresh.sessions('codex')), [CHAT_A.conversationId]);
    assert.deepEqual(fresh.sessions('claude'), {});
    const env = environment('codex', false, {
        threadSessions: true, displayed: CHAT_A, storedSessions: {codex: {[CHAT_A.conversationId]: {usedAt: 1}}},
    });
    assert.equal(env.placeholder('codex'), 'The Codex session of this thread is not running');
    env.button('Resume').click();
    env.sockets[0].open();
    assert.ok(env.init(env.sockets[0]).initialCommand.endsWith(threadLaunch('codex', CHAT_A.conversationId)));
});

test('Close ends only the session of the displayed thread, which stays resumable', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    const close = env.elements.find(node => node.title === 'Close');
    assert.equal(close.disabled, true);
    env.button('Start').click();
    env.sockets[0].open();
    env.page.displayed = CHAT_B;
    env.tick();
    assert.equal(close.disabled, true);
    env.button('Start').click();
    env.sockets[1].open();
    assert.equal(close.disabled, false);
    close.click();
    assert.equal(close.textContent, 'Close this session? \u2715');
    close.click();
    assert.ok(env.sockets[1].closed);
    assert.ok(env.terminals[1].disposed);
    assert.ok(!env.sockets[0].closed);
    assert.ok(!env.terminals[0].disposed);
    assert.ok(env.intervals.every(interval => !interval.cleared));
    assert.equal(env.document.getElementById('claude-terminal-panel').isConnected, true);
    assert.equal(env.placeholder(), 'The Claude session of this thread is not running');
    assert.equal(close.textContent, '\u2715');
    assert.equal(close.disabled, true);
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(close.disabled, false);
    env.page.displayed = CHAT_B;
    env.tick();
    env.button('Resume').click();
    env.sockets[2].open();
    assert.ok(env.init(env.sockets[2]).initialCommand.endsWith(threadLaunch('claude', CHAT_B.conversationId)));
});

test('a Close armed in one thread never closes the session of the next thread displayed', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    env.page.displayed = CHAT_B;
    env.tick();
    env.button('Start').click();
    env.sockets[1].open();
    const close = env.elements.find(node => node.title === 'Close');
    close.click();
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(close.textContent, '\u2715');
    close.click();
    assert.ok(env.sockets.every(socket => !socket.closed));
    close.click();
    assert.ok(env.sockets[0].closed);
    assert.ok(!env.sockets[1].closed);
});

test('only a deliberate second click on Close closes the session, never a double-click', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    const close = env.elements.find(node => node.title === 'Close');
    close.onclick({detail: 1, stopPropagation() {}});
    assert.deepEqual(close.children, []);
    close.onclick({detail: 2, stopPropagation() {}});
    let bubbled = false;
    close.ondblclick?.({stopPropagation() { bubbled = true; }});
    assert.ok(bubbled);
    assert.ok(!env.sockets[0].closed);
    close.onclick({detail: 1, stopPropagation() {}});
    assert.ok(env.sockets[0].closed);
});

test('a Close left unconfirmed gets back the colour of the other buttons', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    const close = env.elements.find(node => node.title === 'Close');
    const minimize = env.elements.find(node => node.title === 'Minimize');
    assert.equal(close.style.color, minimize.style.color);
    close.click();
    assert.notEqual(close.style.color, minimize.style.color);
    env.flush();
    assert.equal(close.textContent, '\u2715');
    assert.equal(close.style.color, minimize.style.color);
});

test('a single closed session is reopened by the terminal button or the shortcut', () => {
    const env = environment('claude', false, {displayed: CHAT_A});
    env.sockets[0].open();
    const close = env.elements.find(node => node.title === 'Close');
    close.click();
    close.click();
    assert.ok(env.sockets[0].closed);
    assert.equal(env.document.getElementById('claude-terminal-panel'), undefined);
    const toggle = env.document.getElementById('claude-terminal-toggle');
    assert.equal(toggle.style.display, 'flex');
    toggle.click();
    assert.equal(env.document.getElementById('claude-terminal-panel').style.height, '350px');
    assert.equal(env.document.getElementById('claude-terminal-toggle'), toggle);
    assert.equal(env.elements.filter(node => node.id === 'claude-terminal-toggle' && node.isConnected).length, 1);
    assert.equal(toggle.style.display, 'none');
    assert.equal(env.sockets.length, 2);
    const reopenedClose = env.elements.find(node => node.title === 'Close' && node.isConnected && node !== close);
    reopenedClose.click();
    reopenedClose.click();
    assert.ok(env.sockets[1].closed);
    env.listeners.keydown({key: '`', ctrlKey: true, preventDefault() {}, stopImmediatePropagation() {}});
    assert.equal(env.document.getElementById('claude-terminal-panel').style.height, '350px');
    assert.equal(env.sockets.length, 3);
});

test('disabled thread sessions keep a single Claude session without following conversations', () => {
    const env = environment('claude', false, {displayed: CHAT_A});
    assert.equal(env.intervals.length, 0);
    assert.equal(env.sockets.length, 1);
    env.sockets[0].open();
    assert.doesNotMatch(env.init(env.sockets[0]).initialCommand, /TEAMS_CONVERSATION_ID|--session-id/);
    assert.equal(env.title(), 'Claude Terminal');
});

test('the chat list marks the conversations of live Claude sessions and those Claude is working on', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    assert.equal(env.indicatorStyle(), undefined);
    env.sockets[0].open();
    assert.equal(env.indicatorStyle(), undefined);
    env.flush();
    assert.equal(env.indicatorStyle().textContent, PULSE_RULE + '\n' +
        '[id="time-chat-list-item_19:alice@unq.gbl.spaces"]::before{content:"";display:inline-block;box-sizing:border-box;' +
        'width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle;border:2px solid #8a8a8a;}');
    assert.ok(env.document.head.children.includes(env.indicatorStyle()));
    const claude = env.terminals[0];
    claude.titleHandler('Claude Code');
    claude.titleHandler('✳ Claude Code');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    claude.titleHandler('◐ Réponse simple ok');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    claude.titleHandler('◑ Réponse simple ok');
    claude.titleHandler('✳ Réponse simple ok');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    claude.titleHandler('eric@eric: ~');
    env.flush();
    assert.deepEqual(env.indicators(), {});
    claude.titleHandler('✳ Claude Code');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    env.sockets[0].onclose();
    env.flush();
    assert.deepEqual(env.indicators(), {});
});

test('the chat list follows the Codex state sequence and ignores other OSC 7501 payloads', () => {
    const env = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    const osc = env.terminals[0].oscHandlers[7501];
    assert.equal(osc('state=idle:app=codex'), true);
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    osc('state=working:app=codex');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    assert.equal(osc('?'), true);
    osc('state=unknown:app=codex');
    osc('state=constructor');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    osc('state=done:app=codex');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    osc('state=clear');
    env.flush();
    assert.deepEqual(env.indicators(), {});
    assert.equal(env.terminals[0].titleHandler, undefined);
});

test('one indicator per conversation shows work by either assistant, and a replaced session leaves it', () => {
    const quoted = {kind: 'chat', conversationId: '19:a"b\\c@thread.v2', threadType: 'GroupChat', title: 'Quoted'};
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    env.context.__teamsAssistantTerminals.activate('codex', false);
    env.button('Start').click();
    env.sockets[1].open();
    env.terminals[0].titleHandler('◐ Analyse');
    env.terminals[1].oscHandlers[7501]('state=idle:app=codex');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    assert.equal(env.indicatorStyle().textContent.split('\n').length, 2);
    env.terminals[0].titleHandler('✳ Analyse');
    env.terminals[1].oscHandlers[7501]('state=working:app=codex');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    env.terminals[1].oscHandlers[7501]('state=done:app=codex');
    env.context.__teamsAssistantTerminals.activate('claude', false);
    env.elements.find(node => node.title === 'New conversation').click();
    env.terminals[0].titleHandler('◐ stale');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    env.sockets[2].open();
    env.page.displayed = quoted;
    env.tick();
    env.button('Start').click();
    env.sockets[3].open();
    env.terminals[3].titleHandler('◐ Citation');
    env.flush();
    const quotedRule = env.indicatorStyle().textContent.split('\n').find(rule => rule.startsWith('[id="time-chat-list-item_19:a\\"b\\\\c@thread.v2"]::before{'));
    assert.ok(quotedRule.endsWith(WORKING_STYLE + '}'));
    env.sockets.slice(1).forEach(socket => socket.onclose());
    env.flush();
    assert.deepEqual(env.indicators(), {});
});

test('the switch button marks the session the other assistant keeps for the displayed thread', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    const switchTo = target => env.elements.find(node => node.dataset.assistantSwitch === target && node.isConnected);
    const mark = target => {
        const style = switchTo(target).children[0].style;
        if (style.display === 'none') return null;
        return style.background === '#3b82f6' && style.animation ? 'working' : style.border === '2px solid #8a8a8a' ? 'live' : 'unknown';
    };
    assert.equal(switchTo('codex').textContent, '⇄ Codex');
    assert.equal(mark('codex'), null);
    assert.equal(switchTo('codex').title, 'Switch to Codex');
    env.button('Start').click();
    env.sockets[0].open();
    env.context.__teamsAssistantTerminals.activate('codex', false);
    assert.equal(mark('claude'), 'live');
    assert.equal(switchTo('claude').title, 'Switch to Claude: its session of this thread is running');
    assert.equal(switchTo('claude')['aria-label'], switchTo('claude').title);
    env.button('Start').click();
    env.sockets[1].open();
    env.context.__teamsAssistantTerminals.activate('claude', false);
    env.terminals[1].oscHandlers[7501]('state=working:app=codex');
    env.flush();
    assert.equal(mark('codex'), 'working');
    assert.equal(switchTo('codex').title, 'Switch to Codex: its session of this thread is working');
    env.page.displayed = CHAT_B;
    env.tick();
    assert.equal(mark('codex'), null);
    assert.equal(switchTo('codex').title, 'Switch to Codex');
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(mark('codex'), 'working');
    env.terminals[0].titleHandler('eric@eric: ~');
    const close = env.elements.find(node => node.title === 'Close');
    close.click();
    close.click();
    assert.equal(env.placeholder(), 'The Claude session of this thread is not running');
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'working'});
    assert.equal(mark('codex'), 'working');
    env.terminals[1].oscHandlers[7501]('state=clear');
    env.flush();
    assert.deepEqual(env.indicators(), {});
    assert.equal(mark('codex'), null);
});

test('a session bound to no conversation, or a single session per assistant, marks no conversation', () => {
    const unbound = environment('claude', false, {threadSessions: true});
    unbound.button('Start').click();
    unbound.sockets[0].open();
    unbound.terminals[0].titleHandler('◐ Travail');
    unbound.flush();
    assert.equal(unbound.indicatorStyle(), undefined);
    const single = environment('claude', false, {displayed: CHAT_A});
    single.sockets[0].open();
    single.terminals[0].titleHandler('◐ Travail');
    single.flush();
    assert.equal(single.indicatorStyle(), undefined);
});

const DETACH_TITLE = 'Detach this session into its own window';
const visibleStart = (env, provider = 'claude') => env.visibleSlots(provider)[0].children[0].children[1];

test('Detach moves the session of the displayed thread into its own window and lets the thread start a new one', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    const detach = env.elements.find(node => node.title === DETACH_TITLE);
    const close = env.elements.find(node => node.title === 'Close');
    const others = ['New conversation', 'Reconnect'].map(title => env.elements.find(node => node.title === title));
    assert.equal(detach.disabled, true);
    assert.ok(!detach.style.opacity);
    assert.equal(close.style.opacity, '0.4');
    env.button('Start').click();
    assert.equal(detach.disabled, true);
    env.sockets[0].open();
    env.flush();
    assert.deepEqual(env.indicators(), {[CHAT_A.conversationId]: 'live'});
    assert.equal(detach.disabled, false);
    detach.click();
    assert.deepEqual(env.sockets[0].sent.at(-1), {type: 'detach', release: {provider: 'claude', conversation: CHAT_A.conversationId}});
    assert.deepEqual([detach, close, ...others].map(button => button.disabled), [true, true, true, true]);
    assert.deepEqual([detach, close, ...others].map(button => button.style.opacity), ['0.4', '0.4', '0.4', '0.4']);
    detach.click();
    assert.equal(env.sockets[0].sent.filter(message => message.type === 'detach').length, 1);
    let bubbled = false;
    detach.ondblclick({stopPropagation() { bubbled = true; }});
    assert.ok(bubbled);
    env.sockets[0].onmessage({data: JSON.stringify({type: 'detached'})});
    assert.ok(env.sockets[0].closed);
    assert.ok(env.terminals[0].disposed);
    assert.deepEqual(env.sessions(), {});
    env.flush();
    assert.deepEqual(env.indicators(), {});
    assert.equal(env.placeholder(), 'The Claude session of this thread continues in its own window');
    assert.equal(env.button('Start').title, 'Start a new Claude session for this thread');
    assert.deepEqual([detach, close, ...others].map(button => button.disabled), [true, true, false, false]);
    env.page.displayed = CHAT_B;
    env.tick();
    env.page.displayed = CHAT_A;
    env.tick();
    env.answer(env.lookups.at(-1), {here: true, elsewhere: ['iop'], unreachable: []});
    assert.equal(env.placeholder(), 'The Claude session of this thread continues in its own window');
    assert.equal(visibleStart(env).textContent, 'Start');
    visibleStart(env).click();
    env.sockets[1].open();
    assert.ok(env.init(env.sockets[1]).initialCommand.endsWith(threadLaunch('claude', CHAT_A.conversationId, ' --new')));
    assert.equal(detach.disabled, false);
    assert.deepEqual(Object.keys(env.sessions()), [CHAT_A.conversationId]);
});

test('a failed detach keeps the session in Teams and shows why for a while', () => {
    const env = environment('codex', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    const detach = env.elements.find(node => node.title === DETACH_TITLE);
    detach.click();
    assert.deepEqual(env.sockets[0].sent.at(-1), {type: 'detach', release: {provider: 'codex', conversation: CHAT_A.conversationId}});
    const minimize = env.elements.find(node => node.title === 'Minimize');
    assert.equal(detach.style.color, minimize.style.color);
    env.sockets[0].onmessage({data: JSON.stringify({type: 'detach-failed', reason: 'Terminator is not installed'})});
    assert.equal(detach.textContent, '↗ Detach failed: Terminator is not installed');
    assert.notEqual(detach.style.color, minimize.style.color);
    assert.equal(detach.disabled, false);
    assert.equal(env.elements.find(node => node.title === 'Close').disabled, false);
    assert.ok(!env.sockets[0].closed);
    env.terminals[0].input('still here');
    assert.deepEqual(env.sockets[0].sent.at(-1), {type: 'input', data: 'still here'});
    env.flush();
    assert.equal(detach.textContent, '↗');
    assert.equal(detach.style.color, minimize.style.color);
    detach.click();
    env.sockets[0].readyState = 3;
    env.sockets[0].onclose();
    assert.equal(detach.disabled, true);
    assert.ok(!detach.style.opacity);
    assert.equal(env.elements.find(node => node.title === 'New conversation').disabled, false);
});

test('a thread whose session record could not be released says so', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    env.elements.find(node => node.title === DETACH_TITLE).click();
    env.sockets[0].onmessage({data: JSON.stringify({type: 'detached', releaseError: 'permission denied'})});
    assert.equal(env.placeholder(),
        'The Claude session of this thread continues in its own window, but this thread still refers to it: permission denied');
});

test('a session detached while another thread is displayed is never closed to limit memory use', () => {
    const env = environment('claude', false, {threadSessions: true, displayed: CHAT_A});
    env.button('Start').click();
    env.sockets[0].open();
    env.elements.find(node => node.title === DETACH_TITLE).click();
    env.page.displayed = CHAT_B;
    env.tick();
    env.clock.now += 3600000;
    const threads = Array.from({length: 8}, (unused, index) => ({...CHAT_B, conversationId: `19:thread-${index}@thread.v2`}));
    for (const thread of threads) {
        env.page.displayed = thread;
        env.tick();
        env.button('Start').click();
        env.sockets.at(-1).open();
    }
    assert.ok(!env.sockets[0].closed);
    env.sockets[0].onmessage({data: JSON.stringify({type: 'detached'})});
    env.page.displayed = CHAT_A;
    env.tick();
    assert.equal(env.placeholder(), 'The Claude session of this thread continues in its own window');
});

test('a single session per assistant detaches without releasing any thread', () => {
    const env = environment('claude', false, {displayed: CHAT_A});
    env.sockets[0].open();
    env.elements.find(node => node.title === DETACH_TITLE).click();
    assert.deepEqual(env.sockets[0].sent.at(-1), {type: 'detach', release: null});
    env.sockets[0].onmessage({data: JSON.stringify({type: 'detached'})});
    assert.equal(env.placeholder(), 'The Claude session continues in its own window');
    assert.equal(env.button('Start').title, 'Start a new Claude session for this window');
    env.button('Start').click();
    env.sockets[1].open();
    assert.match(env.init(env.sockets[1]).initialCommand, /cd '__USER_HOME__' && \/tmp\/teams-claude-agent; exec bash/);
});
