const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(`${__dirname}/ng_chat.js`, 'utf8').replace("'__NG_CHAT_URL__'", JSON.stringify('https://ng.example.test/'));
const CHAT_ORIGIN = 'https://ng.example.test';
const frameSource = fs.readFileSync(`${__dirname}/ng_chat_frame.js`, 'utf8').replace("'__NG_CHAT_ORIGIN__'", JSON.stringify(CHAT_ORIGIN));
const CONVERSATION = '19:alice@unq.gbl.spaces';
const TEAMS_TITLE = '(2) Conversation | Alice | Microsoft Teams';

class FakeMutationObserver {
    constructor(callback) { this.callback = callback; this.active = false; }
    observe(target, options) { this.active = true; this.target = target; this.options = options; FakeMutationObserver.all.push(this); }
    disconnect() { this.active = false; }
    static notify() { FakeMutationObserver.all.filter(observer => observer.active).forEach(observer => observer.callback([])); }
}
FakeMutationObserver.all = [];

function compound(selector) {
    const parts = {attributes: []};
    const tag = /^[a-z]+/i.exec(selector);
    if (tag) parts.tag = tag[0].toUpperCase();
    const id = /#([\w-]+)/.exec(selector);
    if (id) parts.id = id[1];
    for (const [, name, value] of selector.matchAll(/\[([\w-]+)="([^"]*)"\]/g)) parts.attributes.push([name, value]);
    return parts;
}

function matchesCompound(node, parts) {
    if (parts.tag && node.tagName !== parts.tag) return false;
    if (parts.id && node.id !== parts.id) return false;
    return parts.attributes.every(([name, value]) => node.getAttribute(name) === value);
}

function matches(node, selector) {
    const chain = selector.trim().split(/\s+/).map(compound);
    if (!matchesCompound(node, chain.at(-1))) return false;
    let index = chain.length - 2;
    for (let ancestor = node.parentNode; ancestor && index >= 0; ancestor = ancestor.parentNode) {
        if (ancestor.tagName && matchesCompound(ancestor, chain[index])) index--;
    }
    return index < 0;
}

function environment({host = 'teams.cloud.microsoft'} = {}) {
    FakeMutationObserver.all = [];
    const intervals = [];
    const listeners = {document: {}, window: {}};
    const page = {conversation: CONVERSATION, focused: true, windowFocused: 0, requests: []};
    class FakeNotification {
        constructor(title, options) { this.title = title; this.options = options; this.closed = 0; FakeNotification.shown.push(this); }
        close() { this.closed++; if (this.onclose) this.onclose(); }
    }
    FakeNotification.shown = [];

    function element(tag) {
        const node = {
            tagName: tag.toUpperCase(), children: [], parentNode: null, attributes: {}, style: {}, listeners: {},
            get id() { return this.attributes.id || ''; },
            set id(value) { this.attributes.id = value; },
            get isConnected() { return this === document.documentElement || Boolean(this.parentNode && this.parentNode.isConnected); },
            get nextElementSibling() { return this.parentNode ? this.parentNode.children[this.parentNode.children.indexOf(this) + 1] || null : null; },
            setAttribute(name, value) { this.attributes[name] = String(value); },
            getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
            hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
            removeAttribute(name) { delete this.attributes[name]; },
            append(...nodes) { nodes.forEach(child => { child.remove(); child.parentNode = this; this.children.push(child); }); },
            after(child) {
                child.remove();
                child.parentNode = this.parentNode;
                this.parentNode.children.splice(this.parentNode.children.indexOf(this) + 1, 0, child);
            },
            remove() {
                if (!this.parentNode) return;
                this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
                this.parentNode = null;
            },
            contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; },
            closest(selector) { for (let node = this; node && node.tagName; node = node.parentNode) if (matches(node, selector)) return node; return null; },
            addEventListener(name, handler) { this.listeners[name] = handler; },
            focus() { document.activeElement = this; },
            getBoundingClientRect() { return this.bounds || {top: 0, right: 0, bottom: 0, left: 0}; },
        };
        return node;
    }

    function all(root) {
        return root.children.flatMap(child => [child, ...all(child)]);
    }

    let title = TEAMS_TITLE;
    const document = {
        get title() { return title; },
        set title(value) { title = String(value); FakeMutationObserver.notify(); },
        createElement: element,
        createElementNS: (namespace, tag) => element(tag),
        querySelector: selector => all(document.documentElement).find(node => matches(node, selector)) || null,
        querySelectorAll: selector => all(document.documentElement).filter(node => matches(node, selector)),
        getElementById: id => all(document.documentElement).find(node => node.id === id) || null,
        hasFocus: () => page.focused,
        addEventListener: (name, handler, capture) => { listeners.document[name] = {handler, capture}; },
        removeEventListener: (name, handler) => { if (listeners.document[name]?.handler === handler) delete listeners.document[name]; },
    };
    document.documentElement = element('html');
    document.head = element('head');
    document.body = element('body');
    document.documentElement.append(document.head, document.body);

    function railButton(label, pressed) {
        const wrapper = element('div');
        const button = element('button');
        button.id = `tile-${label}`;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-pressed', String(pressed));
        wrapper.append(button);
        return {wrapper, button};
    }

    const rail = element('div');
    rail.setAttribute('data-tid', 'app-bar-wrapper');
    rail.bounds = {top: 48, right: 68, bottom: 1048, left: 0};
    const container = element('div');
    const apps = element('div');
    const chat = railButton('Conversation', true);
    const calendar = railButton('Calendrier', false);
    apps.append(chat.wrapper, calendar.wrapper);
    const end = element('div');
    end.setAttribute('data-tid', 'app-bar-overflow');
    const store = element('div');
    const more = element('div');
    const moreButton = element('button');
    moreButton.setAttribute('data-tid', 'appbar-flyout-button');
    more.append(moreButton);
    const filler = element('div');
    end.append(store, more, filler);
    container.append(apps, end);
    rail.append(container);
    document.body.append(rail);

    const context = {
        document, console, location: {hostname: host}, MutationObserver: FakeMutationObserver, Notification: FakeNotification, JSON, Object,
        focus: () => { page.windowFocused++; },
        __teamsNgChatRequest: payload => page.requests.push(JSON.parse(payload)),
        addEventListener: (name, handler) => { listeners.window[name] = handler; },
        removeEventListener: (name, handler) => { if (listeners.window[name] === handler) delete listeners.window[name]; },
        setInterval: (handler, delay) => intervals.push({handler, delay, cleared: false}),
        clearInterval: id => { intervals[id - 1].cleared = true; },
        __teamsAssistantDisplayedConversation: () => {
            if (!page.conversation) throw new Error('No Teams conversation with a compose box is displayed');
            return {conversationId: page.conversation};
        },
    };
    context.window = context;
    vm.createContext(context);
    function install() { vm.runInContext(source, context); }
    install();

    function click(target) {
        const event = {target, stopPropagation() { this.stopped = true; }};
        const capture = listeners.document.click;
        if (capture) capture.handler(event);
        for (let node = target; node && !event.stopped; node = node.parentNode) node.listeners.click?.(event);
    }
    function tick() {
        intervals.filter(timer => !timer.cleared).forEach(timer => timer.handler());
    }
    const ng = () => document.getElementById('teams-ng-chat-button');
    const badge = () => document.getElementById('teams-ng-chat-badge');
    const view = () => document.getElementById('teams-ng-chat-view');
    const isOpen = () => document.body.hasAttribute('data-teams-ng-chat-open');
    page.conversations = () => page.requests.filter(request => 'conversation' in request);
    return {context, document, page, rail, end, more, filler, chat, calendar, intervals, listeners, install, click, tick, ng, badge, view, isOpen, notifications: FakeNotification.shown};
}

test('the chat learns whether Teams shows it', () => {
    const env = environment();
    env.click(env.ng());
    env.click(env.ng());
    env.click(env.ng());
    env.context.__teamsNgChat.open();
    env.click(env.chat.button);
    env.click(env.ng());
    env.context.__teamsNgChat.uninstall();
    const shown = env.page.requests.map(request => request.shown);
    assert.deepEqual(shown, [false, true, false, true, false, true, false]);
});

test('the button follows the more apps button in the rail and the chat loads hidden next to the rail', () => {
    const env = environment();
    const item = env.document.getElementById('teams-ng-chat-item');
    assert.equal(item.parentNode, env.end);
    assert.equal(env.more.nextElementSibling, item);
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG');
    assert.equal(env.ng().getAttribute('aria-pressed'), 'false');
    const frame = env.view().children.find(child => child.tagName === 'IFRAME');
    assert.equal(frame.src, 'https://ng.example.test/');
    assert.equal(frame.parentNode, env.view());
    assert.match(frame.getAttribute('allow'), /microphone/);
    assert.equal(env.view().parentNode, env.document.body);
    assert.equal(env.view().style.left, '68px');
    assert.equal(env.view().style.top, '48px');
    assert.equal(env.isOpen(), false);
    assert.ok(env.document.getElementById('teams-ng-chat-style').textContent.includes('#teams-ng-chat-view{position:fixed'));
});

test('the button shows the chat over the Teams content and hides it again', () => {
    const env = environment();
    env.click(env.ng().children[0]);
    assert.equal(env.isOpen(), true);
    assert.equal(env.ng().getAttribute('aria-pressed'), 'true');
    assert.equal(env.document.activeElement.tagName, 'IFRAME');
    env.click(env.ng());
    assert.equal(env.isOpen(), false);
    assert.equal(env.ng().getAttribute('aria-pressed'), 'false');
});

test('any other rail button gives the Teams content back', () => {
    const env = environment();
    env.click(env.ng());
    env.click(env.end);
    assert.equal(env.isOpen(), true);
    env.click(env.chat.button);
    assert.equal(env.isOpen(), false);
    assert.equal(env.ng().getAttribute('aria-pressed'), 'false');
});

test('a failed chat load is explained and can be retried without leaving NG', () => {
    const env = environment();
    env.click(env.ng());
    env.context.__teamsNgChat.loadError('HTTP 404');
    const status = env.document.getElementById('teams-ng-chat-load-error');
    assert.match(status.textContent, /HTTP 404/);
    assert.match(status.textContent, /https:\/\/ng.example.test\//);
    assert.equal(status.hasAttribute('hidden'), false);
    const frame = env.view().children.find(child => child.tagName === 'IFRAME');
    frame.src = 'about:blank';
    env.click(env.document.getElementById('teams-ng-chat-reload'));
    assert.equal(frame.src, 'https://ng.example.test/');
    assert.equal(status.hasAttribute('hidden'), true);
    assert.equal(env.isOpen(), true);
    env.context.__teamsNgChat.loadError('Connection failed');
    env.context.__teamsNgChat.loadError(null);
    assert.equal(status.hasAttribute('hidden'), true);
});

test('the window button requests the configured chat in a separate window and reports failures', () => {
    const env = environment();
    env.click(env.ng());
    const button = env.document.getElementById('teams-ng-chat-open-window');
    env.click(button);
    assert.equal(env.page.requests.at(-1).openWindow, true);
    assert.equal(button.disabled, true);
    assert.equal(env.isOpen(), true);
    env.context.__teamsNgChat.windowOpened(false);
    assert.equal(button.disabled, false);
    const error = env.document.getElementById('teams-ng-chat-window-error');
    assert.equal(error.hasAttribute('hidden'), false);
    env.click(button);
    env.context.__teamsNgChat.windowOpened(true);
    assert.equal(button.disabled, false);
    assert.equal(error.hasAttribute('hidden'), true);
});

test('a Teams app opened without the rail, such as by its shortcut, gives the Teams content back', () => {
    const env = environment();
    env.click(env.ng());
    env.chat.button.setAttribute('aria-pressed', 'false');
    env.tick();
    assert.equal(env.isOpen(), true, 'no app pressed while Teams renders the rail');
    env.calendar.button.setAttribute('aria-pressed', 'true');
    env.tick();
    assert.equal(env.isOpen(), false);
});

test('a Teams conversation opened elsewhere, such as from a notification, gives the Teams content back', () => {
    const env = environment();
    env.click(env.ng());
    env.page.conversation = null;
    env.tick();
    assert.equal(env.isOpen(), true, 'no conversation while Teams renders it');
    env.page.conversation = CONVERSATION;
    env.tick();
    assert.equal(env.isOpen(), true);
    env.page.conversation = '19:bob@unq.gbl.spaces';
    env.tick();
    assert.equal(env.isOpen(), false);
});

test('the button is put back after Teams renders the rail again, and the chat follows the rail', () => {
    const env = environment();
    env.document.getElementById('teams-ng-chat-item').remove();
    env.rail.bounds = {top: 60, right: 72, bottom: 1048, left: 0};
    env.tick();
    assert.equal(env.more.nextElementSibling, env.document.getElementById('teams-ng-chat-item'));
    assert.equal(env.view().style.left, '72px');
    assert.equal(env.view().style.top, '60px');
});

test('a new injection replaces the previous one', () => {
    const env = environment();
    env.click(env.ng());
    env.install();
    assert.equal(env.intervals.filter(timer => !timer.cleared).length, 1);
    assert.equal(env.document.querySelectorAll('#teams-ng-chat-item').length, 1);
    assert.equal(env.document.querySelectorAll('#teams-ng-chat-view').length, 1);
    assert.equal(env.document.querySelectorAll('#teams-ng-chat-style').length, 1);
    assert.equal(env.isOpen(), false);
    env.click(env.ng());
    assert.equal(env.isOpen(), true);
});

test('nothing is installed outside the Teams page', () => {
    const env = environment({host: 'login.microsoftonline.com'});
    assert.equal(env.ng(), null);
    assert.equal(env.view(), null);
    assert.equal(env.intervals.length, 0);
    assert.equal(env.context.__teamsNgChat, undefined);
});

test('the window title names the NG chat while it is shown and keeps the Teams unread count for the tray', () => {
    const env = environment();
    env.click(env.ng());
    assert.equal(env.document.title, '(2) myIstra NG | Microsoft Teams');
    env.context.__teamsNgChat.update({unread: null, title: 'ngIstra - Eric - Conversations'});
    assert.equal(env.document.title, '(2) ngIstra - Eric - Conversations | Microsoft Teams');
    env.document.title = '(3) Conversation | Alice | Microsoft Teams';
    assert.equal(env.document.title, '(3) ngIstra - Eric - Conversations | Microsoft Teams');
    env.document.title = 'Conversation | Alice | Microsoft Teams';
    assert.equal(env.document.title, 'ngIstra - Eric - Conversations | Microsoft Teams');
    env.click(env.chat.button);
    assert.equal(env.document.title, 'Conversation | Alice | Microsoft Teams');
    env.document.title = '(1) Activité | Microsoft Teams';
    env.context.__teamsNgChat.close();
    env.context.__teamsNgChat.update({unread: 1, title: 'ngIstra - Eric - Tasks'});
    assert.equal(env.document.title, '(1) Activité | Microsoft Teams');
});

test('removing the chat while it is shown gives Teams its title back', () => {
    const env = environment();
    env.click(env.ng());
    env.document.title = '(4) Conversation | Bob | Microsoft Teams';
    env.context.__teamsNgChat.uninstall();
    assert.equal(env.document.title, '(4) Conversation | Bob | Microsoft Teams');
    assert.equal(env.document.body.hasAttribute('data-teams-ng-chat-open'), false);
    env.document.title = 'Calendrier | Microsoft Teams';
    assert.equal(env.document.title, 'Calendrier | Microsoft Teams');
});

test('the button shows the number of unread NG messages, or a dot while it cannot be counted', () => {
    const env = environment();
    assert.equal(env.badge().hasAttribute('hidden'), true);
    env.context.__teamsNgChat.update({unread: 2, title: 'ngIstra'});
    assert.equal(env.badge().hasAttribute('hidden'), false);
    assert.equal(env.badge().textContent, '2');
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG (2 unread)');
    assert.equal(env.ng().title, 'myIstra NG (2 unread)');
    env.context.__teamsNgChat.update({unread: 150, title: 'ngIstra'});
    assert.equal(env.badge().textContent, '99+');
    env.context.__teamsNgChat.update({unread: null, title: 'ngIstra'});
    assert.equal(env.badge().textContent, '99+', 'an unknown count keeps the last one');
    env.context.__teamsNgChat.update({unread: null, uncounted: true, title: 'ngIstra'});
    assert.equal(env.badge().hasAttribute('hidden'), false);
    assert.equal(env.badge().hasAttribute('data-uncounted'), true);
    assert.equal(env.badge().textContent, '');
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG (unread messages)');
    env.context.__teamsNgChat.update({unread: 3, uncounted: false, title: 'ngIstra'});
    assert.equal(env.badge().hasAttribute('data-uncounted'), false);
    assert.equal(env.badge().textContent, '3');
    env.context.__teamsNgChat.update({unread: 0, title: 'ngIstra'});
    assert.equal(env.badge().hasAttribute('hidden'), true);
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG');
    assert.ok(env.document.getElementById('teams-ng-chat-style').textContent.includes('#teams-ng-chat-badge[data-uncounted]{'));
});

test('an NG notification shows in Teams without sound and its click shows the chat with its conversation', () => {
    const env = environment();
    env.context.__teamsNgChat.notify({id: 1, title: 'Nicolas Coevoet', body: 'hello', icon: 'data:image/png;base64,AA==', tag: 'conversation-723', conversation: '723'});
    const [shown] = env.notifications;
    assert.equal(shown.title, 'Nicolas Coevoet');
    assert.deepEqual({...shown.options}, {body: 'hello', silent: true, type: 'ng-chat', icon: 'data:image/png;base64,AA==', tag: 'teams-ng-chat-conversation-723', renotify: true});
    shown.onclick();
    assert.equal(env.page.windowFocused, 1);
    assert.equal(env.isOpen(), true);
    assert.deepEqual(env.page.conversations(), [{conversation: '723'}]);
});

test('a call notification of NG keeps its lines and opens the chat without asking for a conversation', () => {
    const env = environment();
    env.click(env.ng());
    env.context.__teamsNgChat.notify({id: 1, title: 'Incoming call\rAlice', body: '', icon: '', tag: '', conversation: null});
    const [shown] = env.notifications;
    assert.equal(shown.title, 'Incoming call');
    assert.deepEqual({...shown.options}, {body: 'Alice', silent: true, type: 'ng-chat'});
    env.click(env.chat.button);
    shown.onclick();
    assert.equal(env.isOpen(), true);
    assert.deepEqual(env.page.conversations(), []);
});

test('a message notification is left to the chat while the chat is shown in the focused window', () => {
    const env = environment();
    const message = {id: 1, title: 'Alice', body: 'hi', icon: '', tag: 'conversation-1', conversation: '1'};
    env.click(env.ng());
    env.context.__teamsNgChat.notify(message);
    assert.equal(env.notifications.length, 0);
    env.page.focused = false;
    env.context.__teamsNgChat.notify(message);
    env.page.focused = true;
    env.click(env.ng());
    env.context.__teamsNgChat.notify({...message, id: 2});
    assert.equal(env.notifications.length, 2);
});

test('NG closes its notifications in Teams, and removing the chat closes the ones left', () => {
    const env = environment();
    const call = {title: 'Incoming call\rAlice', body: '', icon: '', tag: '', conversation: null};
    env.context.__teamsNgChat.notify({...call, id: 1});
    env.context.__teamsNgChat.notify({...call, id: 2});
    env.context.__teamsNgChat.notify({...call, id: 3});
    const [first, second, third] = env.notifications;
    env.context.__teamsNgChat.closeNotification(1);
    env.context.__teamsNgChat.closeNotification(1);
    env.context.__teamsNgChat.closeNotification(9);
    assert.equal(first.closed, 1);
    second.close();
    env.context.__teamsNgChat.closeNotification(2);
    assert.equal(second.closed, 1, 'a notification closed in Teams is forgotten');
    env.context.__teamsNgChat.uninstall();
    assert.equal(third.closed, 1);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const settle = () => new Promise(resolve => setTimeout(resolve, 1)).then(flush);

function frame({binding = true, origin = CHAT_ORIGIN} = {}) {
    const reports = [];
    const clock = {now: 0};
    const icons = {};
    const page = {filter: null, title: 'ngIstra - Eric - Conversations', items: [], events: [], visibility: 'visible', descriptions: {}, described: 0};
    class FakeDocument {
        get visibilityState() { return page.visibility; }
        get hidden() { return page.visibility === 'hidden'; }
    }
    const document = Object.assign(new FakeDocument(), {
        querySelector: selector => selector === '[data-testid="conversation-list-filter-unread"]' ? page.filter : null,
        querySelectorAll: selector => selector === '[data-testid="conversation-list-item"]' ? page.items : [],
        dispatchEvent: event => page.events.push(event.type),
        getElementById: id => id in page.descriptions ? {textContent: page.descriptions[id]} : null,
    });
    Object.defineProperty(document, 'title', {get: () => page.title});
    class FakeFileReader {
        readAsDataURL(blob) { this.result = `data:${blob.type};base64,${blob.data}`; Promise.resolve().then(() => this.onload()); }
    }
    const context = {
        document, Document: FakeDocument, JSON, parseInt, Object, Array, String, Promise, EventTarget, Event, MutationObserver: FakeMutationObserver, FileReader: FakeFileReader,
        location: {origin},
        Date: {now: () => clock.now},
        isNaN, setTimeout,
        fetch: url => icons[url] ? Promise.resolve({ok: true, blob: () => Promise.resolve(icons[url])}) : Promise.reject(new TypeError('Failed to fetch')),
        Notification: 'the denied one',
    };
    context.window = context;
    if (binding) context.__teamsNgChatReport = payload => reports.push(JSON.parse(payload));
    vm.createContext(context);
    const run = () => vm.runInContext(frameSource, context);
    run();
    function unreadFilter(count) {
        const badge = {textContent: String(count)};
        return {
            classList: {contains: name => name === 'mat-badge-hidden' && count === 0},
            querySelector: selector => selector === '.mat-badge-content' ? badge : null,
        };
    }
    function conversation(id, title, tooltip, unread, photo) {
        const parts = {
            '[data-testid="conversation-list-item-title"]': title === null ? null : {textContent: ` ${title} `},
            '[data-testid="conversation-list-item-preview"]': {textContent: ' typing… '},
            '[data-testid="conversation-list-item-badge"]': unread ? {textContent: ` ${unread} `} : null,
            img: photo ? {src: photo} : null,
        };
        const attributes = {'data-conversation-id': id};
        if (tooltip !== null) {
            page.described += 1;
            page.descriptions[`cdk-describedby-message-${page.described}`] = tooltip;
            attributes['aria-describedby'] = `cdk-describedby-message-other cdk-describedby-message-${page.described}`;
        }
        return {clicks: 0, getAttribute: name => attributes[name] ?? null, querySelector: selector => parts[selector] ?? null, click() { this.clicks++; }};
    }
    return {context, document, page, clock, icons, reports, run, unreadFilter, conversation, changed: () => FakeMutationObserver.notify()};
}

test('the chat frame reports its unread messages and its title, only when they change', () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    const state = (unread, title, uncounted = false) => ({kind: 'state', unread, uncounted, title});
    const conversations = counts => counts.map((count, index) => chat.conversation(String(index), 'C' + index, null, count));
    assert.deepEqual(chat.reports, [{kind: 'ready'}, state(null, 'ngIstra - Eric - Conversations')]);
    chat.page.filter = chat.unreadFilter(0);
    chat.page.items = conversations([0, 0]);
    chat.changed();
    chat.changed();
    chat.page.filter = chat.unreadFilter(2);
    chat.page.items = conversations([1, 0, 4]);
    chat.changed();
    chat.page.title = 'ngIstra - Eric - Tasks';
    chat.changed();
    chat.page.items = conversations([1, '9+']);
    chat.changed();
    chat.page.items = conversations([1, 2]);
    chat.changed();
    chat.page.items = conversations([1, 0]);
    chat.changed();
    chat.page.filter = null;
    chat.changed();
    assert.deepEqual(chat.reports.slice(2), [
        state(0, 'ngIstra - Eric - Conversations'),
        state(5, 'ngIstra - Eric - Conversations'),
        state(5, 'ngIstra - Eric - Tasks'),
        state(null, 'ngIstra - Eric - Tasks', true),
        state(3, 'ngIstra - Eric - Tasks'),
        state(null, 'ngIstra - Eric - Tasks', true),
        state(null, 'ngIstra - Eric - Tasks'),
    ], 'a count that is not a number, or an unread conversation missing from the list, leaves the count unknown');
    chat.run();
    chat.changed();
    assert.equal(chat.reports.length, 9, 'a second run of the script does not watch twice');
});

test('the chat frame watches nothing without its binding, and another frame of Teams nothing at all', () => {
    for (const options of [{binding: false}, {origin: 'https://outlook.office.com'}]) {
        FakeMutationObserver.all = [];
        const other = frame(options);
        assert.equal(FakeMutationObserver.all.length, 0);
        assert.deepEqual(other.reports, []);
        assert.equal(other.context.Notification, 'the denied one');
        assert.equal(other.context.__teamsNgChatShowConversation, undefined);
        assert.equal(other.document.visibilityState, 'visible');
    }
});

test('NG may notify through Teams: its notifications are reported with their icon and closed through Teams', async () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    const {Notification} = chat.context;
    assert.equal(Notification.permission, 'granted');
    const answers = [];
    assert.equal(await Notification.requestPermission(answer => answers.push(answer)), 'granted');
    assert.deepEqual(answers, ['granted']);
    chat.icons['https://ng.example.test/alice.png'] = {type: 'image/png', size: 100, data: 'QUxJQ0U='};
    const call = new Notification('Incoming call\rAlice', {icon: 'https://ng.example.test/alice.png', tag: '42', requireInteraction: true});
    const closes = [];
    call.addEventListener('close', () => closes.push('close'), {once: true});
    await flush();
    assert.deepEqual(chat.reports.slice(2), [{title: 'Incoming call\rAlice', body: '', tag: '42', kind: 'notify', id: 1, icon: 'data:image/png;base64,QUxJQ0U='}]);
    call.close();
    assert.deepEqual(chat.reports.at(-1), {kind: 'close', id: 1});
    assert.deepEqual(closes, ['close']);
    const early = new Notification('Voicemail\rBob', {icon: 'https://ng.example.test/alice.png'});
    early.close();
    await flush();
    assert.deepEqual(chat.reports.slice(4), [{kind: 'close', id: 2}], 'a notification closed before its icon was read is never shown');
});

test('only a small picture fetched by the chat becomes a notification icon', async () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    chat.icons['https://ng.example.test/vector.svg'] = {type: 'image/svg+xml', size: 100, data: 'PHN2Zz4='};
    chat.icons['https://ng.example.test/huge.png'] = {type: 'image/png', size: 300 * 1024, data: 'AA=='};
    for (const icon of ['https://ng.example.test/vector.svg', 'https://ng.example.test/huge.png', 'https://ng.example.test/missing.png', undefined]) {
        new chat.context.Notification('Call', {icon});
    }
    await flush();
    assert.deepEqual(chat.reports.slice(2).map(report => report.icon), ['', '', '', '']);
});

test('a new message in a conversation is reported with its sender once the conversation list has settled', async () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    chat.icons['https://ng.example.test/nicolas.png'] = {type: 'image/jpeg', size: 10, data: 'TklDTw=='};
    const list = (unread, last = 'hello you') => [
        chat.conversation('726', 'Éric Blanquer', 'Éric Blanquer \u2013 11/12/2026 12:13\nHello', unread[726]),
        chat.conversation('723', 'Nicolas Coevoet', `Nicolas Coevoet \u2013 11/12/2026 12:32\n${last}\nsecond line`, unread[723], 'https://ng.example.test/nicolas.png'),
    ];
    const notified = () => chat.reports.filter(report => report.kind === 'notify');
    chat.page.items = list({726: 1, 723: 0});
    chat.changed();
    chat.clock.now = 1000;
    chat.page.items = list({726: 2, 723: 0});
    chat.changed();
    await settle();
    assert.deepEqual(notified(), [], 'the unread conversations found while the list loads are not new');
    chat.clock.now = 6000;
    chat.page.items = list({726: 2, 723: 1}, 'an older message');
    chat.changed();
    chat.page.items = list({726: 2, 723: 1});
    chat.changed();
    await settle();
    assert.deepEqual(notified(), [{
        title: 'Nicolas Coevoet', body: 'hello you\nsecond line', tag: 'conversation-723', conversation: '723', kind: 'notify', id: 1, icon: 'data:image/jpeg;base64,TklDTw==',
    }], 'the message is read once the list has shown it, not from the typing preview');
    chat.page.items = [];
    chat.changed();
    chat.page.items = list({726: 2, 723: 1});
    chat.changed();
    chat.page.items = list({726: 2, 723: 0});
    chat.changed();
    chat.page.items = list({726: 2, 723: 1});
    chat.changed();
    chat.page.items = [];
    await settle();
    assert.equal(notified().length, 1, 'a conversation gone from the list before its message is read is not notified');
    chat.page.items = list({726: 2, 723: 0});
    chat.changed();
    chat.page.items = [
        ...list({726: 3, 723: 1}),
        chat.conversation('730', 'All', 'Nicolas Coevoet \u2013 11/12/2026 12:41\nnews', 1),
        chat.conversation('731', null, 'untitled', 1),
        chat.conversation('732', 'Team', 'Team\nGroup chat \u00b7 3 members', 1),
        chat.conversation('733', 'Bob', null, 1),
    ];
    chat.changed();
    await settle();
    const later = notified().slice(1).map(report => [report.id, report.conversation, report.title, report.body]).sort((first, second) => first[0] - second[0]);
    assert.deepEqual(later, [
        [2, '726', 'Éric Blanquer', 'Hello'],
        [3, '723', 'Nicolas Coevoet', 'hello you\nsecond line'],
        [4, '730', 'All', 'Nicolas Coevoet: news'],
        [5, '732', 'Team', ''],
        [6, '733', 'Bob', ''],
    ]);
});

test('Teams can show a conversation of the chat list', () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    chat.page.items = [chat.conversation('726', 'Éric', null, 0), chat.conversation('723', 'Nicolas', null, 0)];
    chat.context.__teamsNgChatShowConversation('723');
    chat.context.__teamsNgChatShowConversation('999');
    assert.deepEqual(chat.page.items.map(item => item.clicks), [0, 1]);
});

test('the chat sees itself hidden while Teams does not show it, so it marks nothing as read', () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    assert.deepEqual(chat.page.events, ['visibilitychange'], 'a chat already running learns at once that it is hidden');
    assert.equal(chat.document.visibilityState, 'hidden');
    assert.equal(chat.document.hidden, true);
    chat.context.__teamsNgChatSetShown(true);
    assert.equal(chat.document.visibilityState, 'visible');
    assert.equal(chat.document.hidden, false);
    chat.page.visibility = 'hidden';
    assert.equal(chat.document.visibilityState, 'hidden', 'a minimized window still hides the shown chat');
    chat.page.visibility = 'visible';
    chat.context.__teamsNgChatSetShown(true);
    chat.context.__teamsNgChatSetShown(false);
    assert.equal(chat.document.visibilityState, 'hidden');
    assert.deepEqual(chat.page.events, ['visibilitychange', 'visibilitychange', 'visibilitychange']);
});
