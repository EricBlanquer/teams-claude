const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(`${__dirname}/ng_chat.js`, 'utf8').replace("'__NG_CHAT_URL__'", JSON.stringify('https://ng.example.test/'));
const frameSource = fs.readFileSync(`${__dirname}/ng_chat_frame.js`, 'utf8');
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
    const page = {conversation: CONVERSATION};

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
        document, console, location: {hostname: host}, MutationObserver: FakeMutationObserver,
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
    return {context, document, page, rail, end, more, filler, chat, calendar, intervals, listeners, install, click, tick, ng, badge, view, isOpen};
}

test('the button follows the more apps button in the rail and the chat loads hidden next to the rail', () => {
    const env = environment();
    const item = env.document.getElementById('teams-ng-chat-item');
    assert.equal(item.parentNode, env.end);
    assert.equal(env.more.nextElementSibling, item);
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG');
    assert.equal(env.ng().getAttribute('aria-pressed'), 'false');
    const frame = env.view().children[0];
    assert.equal(frame.src, 'https://ng.example.test/');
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
    assert.equal(env.document.activeElement, env.view().children[0]);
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

test('the button shows the number of unread NG conversations', () => {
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
    env.context.__teamsNgChat.update({unread: 0, title: 'ngIstra'});
    assert.equal(env.badge().hasAttribute('hidden'), true);
    assert.equal(env.ng().getAttribute('aria-label'), 'myIstra NG');
});

function frame({binding = true} = {}) {
    const reports = [];
    const page = {filter: null, title: 'ngIstra - Eric - Conversations'};
    const document = {
        get title() { return page.title; },
        querySelector: selector => selector === '[data-testid="conversation-list-filter-unread"]' ? page.filter : null,
    };
    const context = {document, JSON, parseInt, MutationObserver: FakeMutationObserver};
    context.window = context;
    if (binding) context.__teamsNgChatState = payload => reports.push(JSON.parse(payload));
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
    return {page, reports, run, unreadFilter, changed: () => FakeMutationObserver.notify()};
}

test('the chat frame reports the unread conversations of its Unread filter and its title, only when they change', () => {
    FakeMutationObserver.all = [];
    const chat = frame();
    assert.deepEqual(chat.reports, [{unread: null, title: 'ngIstra - Eric - Conversations'}]);
    chat.page.filter = chat.unreadFilter(0);
    chat.changed();
    chat.changed();
    chat.page.filter = chat.unreadFilter(3);
    chat.changed();
    chat.page.title = 'ngIstra - Eric - Tasks';
    chat.changed();
    assert.deepEqual(chat.reports.slice(1), [
        {unread: 0, title: 'ngIstra - Eric - Conversations'},
        {unread: 3, title: 'ngIstra - Eric - Conversations'},
        {unread: 3, title: 'ngIstra - Eric - Tasks'},
    ]);
    chat.run();
    chat.changed();
    assert.equal(chat.reports.length, 4, 'a second run of the script does not watch twice');
});

test('the chat frame watches nothing without its binding', () => {
    FakeMutationObserver.all = [];
    const chat = frame({binding: false});
    assert.equal(FakeMutationObserver.all.length, 0);
    assert.deepEqual(chat.reports, []);
});
