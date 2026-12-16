const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const source = fs.readFileSync(`${__dirname}/teams_graph.js`, 'utf8');
const NOW_SECONDS = 1_800_000_000;
const ACCOUNT = 'user-id.tenant-id';
const SEND_SCOPES = 'openid https://graph.microsoft.com/ChatMessage.Send https://graph.microsoft.com/ChannelMessage.Send';
const CHAT_SCOPES = 'https://ic3.teams.office.com/Teams.AccessAsUser.All https://ic3.teams.office.com/.default';
const CHAT_ID = '19:abc_def@unq.gbl.spaces';
const CHANNEL_ID = '19:channel@thread.tacv2';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const CHAT_SERVICE = 'https://teams.example/api/chatsvc/emea';
const ME_URL = '/me?$select=id,displayName';
const TOKEN_URL = 'POST https://login.microsoftonline.com/tenant-id/oauth2/v2.0/token';
const CHAT_MESSAGES = `POST ${GRAPH}/chats/${encodeURIComponent(CHAT_ID)}/messages`;
const CHAT_MEMBERS = `GET ${GRAPH}/chats/${encodeURIComponent(CHAT_ID)}/members`;
const CHANNEL_PATH = `${GRAPH}/teams/team-x/channels/${encodeURIComponent(CHANNEL_ID)}`;
const DIALOG_ID = 'teams-assistant-send-confirmation';
const HTML_RULES = JSON.parse(execFileSync('python3', ['-c', 'import json, teams_graph; print(json.dumps(teams_graph.HTML_RULES))'], {cwd: __dirname}));
const VOID_TAGS = new Set(['br', 'hr']);
const AUTHOR_ID = '788131fa-e0d9-401b-b065-d221204dcd05';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ELEMENT_NODE = 1;
const VIEWPORT_WIDTH = 1920;
const VIEWPORT_HEIGHT = 1016;
const KEPT_DATABASE = 'teams-assistant-kept-messages';
const KEPT_STORE = 'messages';
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = NOW_SECONDS * 1000;

class FakeText {
    constructor(data) {
        this.data = data;
        this.parent = null;
    }

    get textContent() {
        return this.data;
    }

    get outerHTML() {
        return this.data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    cloneNode() {
        return new FakeText(this.data);
    }

    descendants() {
        return [];
    }
}

class FakeElement {
    constructor(owner, tag) {
        this.owner = owner;
        this.localName = tag;
        this.tagName = tag.toUpperCase();
        this.style = {};
        this.attributeMap = new Map();
        this.children = [];
        this.listeners = {};
        this.parent = null;
    }

    get attributes() {
        return Array.from(this.attributeMap, ([name, value]) => ({name, value}));
    }

    setAttribute(name, value) {
        this.attributeMap.set(name, String(value));
    }

    getAttribute(name) {
        return this.attributeMap.get(name) ?? null;
    }

    hasAttribute(name) {
        return this.attributeMap.has(name);
    }

    removeAttribute(name) {
        this.attributeMap.delete(name);
    }

    get textContent() {
        return this.children.map(child => child.textContent).join('');
    }

    set textContent(text) {
        this.children = [];
        this.append(new FakeText(text));
    }

    get innerHTML() {
        return this.children.map(child => child.outerHTML).join('');
    }

    get outerHTML() {
        const attributes = this.attributes.map(({name, value}) => ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
        return `<${this.localName}${attributes}>` + (VOID_TAGS.has(this.localName) ? '' : `${this.innerHTML}</${this.localName}>`);
    }

    cloneNode() {
        const clone = new FakeElement(this.owner, this.localName);
        this.attributeMap.forEach((value, name) => clone.setAttribute(name, value));
        clone.append(...this.children.map(child => child.cloneNode()));
        return clone;
    }

    get nodeType() {
        return ELEMENT_NODE;
    }

    matches(selector) {
        if (selector === '*') return true;
        const attribute = /^\[([\w-]+)(?:(\^?)="([^"]*)")?\]$/.exec(selector);
        if (attribute) {
            const value = attribute[1] === 'id' ? this.id ?? null : this.getAttribute(attribute[1]);
            if (attribute[3] === undefined) return value !== null;
            return attribute[2] ? String(value).startsWith(attribute[3]) : value === attribute[3];
        }
        if (selector.startsWith('.')) return String(this.className || '').split(' ').includes(selector.slice(1));
        return this.localName === selector;
    }

    querySelectorAll(selector) {
        return this.descendants().filter(node => node instanceof FakeElement && node.matches(selector));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    closest(selector) {
        let node = this;
        while (node && !node.matches(selector)) node = node.parent;
        return node;
    }

    contains(other) {
        let node = other;
        while (node && node !== this) node = node.parent;
        return node === this;
    }

    getBoundingClientRect() {
        return this.rect;
    }

    get parentElement() {
        return this.parent instanceof FakeElement ? this.parent : null;
    }

    get nextElementSibling() {
        const siblings = this.parent ? this.parent.children.filter(node => node instanceof FakeElement) : [];
        return siblings[siblings.indexOf(this) + 1] || null;
    }

    get previousElementSibling() {
        const siblings = this.parent ? this.parent.children.filter(node => node instanceof FakeElement) : [];
        return siblings[siblings.indexOf(this) - 1] || null;
    }

    before(node) {
        node.parent = this.parent;
        this.parent.children.splice(this.parent.children.indexOf(this), 0, node);
    }

    after(node) {
        node.parent = this.parent;
        this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node);
    }

    append(...nodes) {
        nodes.forEach(node => {
            node.parent = this;
            this.children.push(node);
        });
    }

    prepend(node) {
        node.parent = this;
        this.children.unshift(node);
    }

    replaceWith(node) {
        this.before(node);
        this.remove();
    }

    remove() {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter(child => child !== this);
        this.parent = null;
    }

    get isConnected() {
        let node = this;
        while (node.parent) node = node.parent;
        return node === this.owner.body;
    }

    addEventListener(type, listener) {
        (this.listeners[type] ||= []).push(listener);
    }

    dispatchEvent(event) {
        (this.events ||= []).push(event);
        (this.listeners[event.type] || []).forEach(listener => listener(event));
    }

    dispatch(type, event = {}) {
        (this.listeners[type] || []).forEach(listener => listener({preventDefault() {}, stopPropagation() {}, ...event}));
    }

    focus() {
        this.owner.activeElement = this;
        if (this.owner.frame) this.owner.frame.owner.activeElement = this.owner.frame;
    }

    descendants() {
        return this.children.flatMap(child => [child, ...child.descendants()]);
    }
}

class FakeFrameDocument {
    constructor(frame) {
        this.frame = frame;
        this.URL = frame.src;
        this.activeElement = null;
        this.listeners = {};
        this.commands = [];
    }

    element(tag, attributes = {}, ...children) {
        const node = new FakeElement(this, tag);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
        node.append(...children.map(child => (typeof child === 'string' ? new FakeText(child) : child)));
        return node;
    }

    addEventListener(type, listener) {
        (this.listeners[type] ||= []).push(listener);
    }

    dispatchEvent(event) {
        (this.events ||= []).push(event);
        (this.listeners[event.type] || []).forEach(listener => listener(event));
    }

    dispatch(type, event = {}) {
        (this.listeners[type] || []).forEach(listener => listener({preventDefault() {}, stopPropagation() {}, ...event}));
    }

    execCommand(...args) {
        this.commands.push(args);
        return true;
    }
}

function accessToken(secret, expiresOn, target = SEND_SCOPES, homeAccountId = ACCOUNT) {
    return {credentialType: 'AccessToken', homeAccountId, target, secret, expiresOn: String(expiresOn)};
}

function chatToken(secret = 'chat-token', expiresOn = NOW_SECONDS + 3600) {
    return accessToken(secret, expiresOn, CHAT_SCOPES);
}

function refreshToken(homeAccountId = ACCOUNT) {
    return {credentialType: 'RefreshToken', homeAccountId, clientId: 'teams-client', secret: 'refresh-secret'};
}

const VALID_TOKENS = [accessToken('graph-token', NOW_SECONDS + 3600), chatToken()];
const CACHE_KEY = crypto.getRandomValues(new Uint8Array(32));
const CACHE_KEY_ID = 'cache-key-id';

function encryptionCookie(key = CACHE_KEY, id = CACHE_KEY_ID) {
    return `other=1; msal.cache.encryption=${encodeURIComponent(JSON.stringify({id, key: Buffer.from(key).toString('base64url')}))}`;
}

async function encryptedRefreshToken(id = CACHE_KEY_ID, credential = refreshToken()) {
    const nonce = crypto.getRandomValues(new Uint8Array(16));
    const baseKey = await crypto.subtle.importKey('raw', CACHE_KEY, 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
        {name: 'HKDF', salt: nonce, hash: 'SHA-256', info: new TextEncoder().encode(credential.clientId)},
        baseKey, {name: 'AES-GCM', length: 256}, false, ['encrypt'],
    );
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv: new Uint8Array(12)}, key, new TextEncoder().encode(JSON.stringify(credential)));
    const value = {id, nonce: Buffer.from(nonce).toString('base64url'), data: Buffer.from(data).toString('base64url'), lastUpdatedAt: '1'};
    return [`msal.2|${credential.homeAccountId}|login.windows.net|refreshtoken|${credential.clientId}|||`, JSON.stringify(value)];
}

function jsonResponse(status, payload) {
    return {ok: status >= 200 && status < 300, status, json: async () => payload};
}

function imageResponse(status, contentType, bytes = []) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: {get: name => (name.toLowerCase() === 'content-type' ? contentType : null)},
        arrayBuffer: async () => new Uint8Array(bytes).buffer,
    };
}

function fileResponse(status, chunks = [], cancelled = []) {
    const remaining = chunks.map(chunk => new Uint8Array(chunk));
    return {
        ok: status >= 200 && status < 300,
        status,
        body: {
            getReader: () => ({
                read: async () => (remaining.length ? {done: false, value: remaining.shift()} : {done: true}),
                cancel: async () => cancelled.push(remaining.length),
            }),
        },
    };
}

function found(body) {
    return {status: 200, body};
}

function conversationUrl(conversationId) {
    return `${CHAT_SERVICE}/v1/users/ME/conversations/${encodeURIComponent(conversationId)}`;
}

function conversation(id, threadProperties = {}, extra = {}) {
    return {id, threadProperties, ...extra};
}

const DEFAULT_CONVERSATIONS = [
    conversation(CHAT_ID, {topic: 'Projet', productThreadType: 'Chat'}),
    conversation(CHANNEL_ID, {topic: 'General', groupId: 'team-x', productThreadType: 'TeamsStandardChannel'}),
    conversation('48:notes', {productThreadType: 'StreamOfNotes'}),
];

class FakeMutationObserver {
    constructor(callback) {
        this.callback = callback;
        this.disconnected = false;
    }

    observe(target, options) {
        this.target = target;
        this.options = options;
    }

    disconnect() {
        this.disconnected = true;
    }

    added(...nodes) {
        this.callback([{addedNodes: nodes}]);
    }
}

class FakeConnection {
    constructor(database) {
        this.database = database;
        this.closed = false;
    }

    get objectStoreNames() {
        return {contains: name => this.database.stores.has(name)};
    }

    createObjectStore(name, {keyPath}) {
        const store = {keyPath, indexes: new Map(), records: new Map()};
        this.database.stores.set(name, store);
        return {createIndex: (indexName, indexPath) => store.indexes.set(indexName, indexPath)};
    }

    transaction(name, mode) {
        if (this.closed) throw new Error('The database connection is closed');
        return new FakeTransaction(this.database.stores.get(name), mode);
    }

    close() {
        this.closed = true;
    }
}

class FakeTransaction {
    constructor(store, mode) {
        this.store = store;
        this.mode = mode;
        this.pending = 0;
        this.done = false;
        this.settle();
    }

    objectStore() {
        return new FakeObjectStore(this);
    }

    schedule(work) {
        this.pending++;
        setImmediate(() => {
            this.pending--;
            work();
            this.settle();
        });
    }

    settle() {
        setImmediate(() => {
            if (this.pending || this.done) return;
            this.done = true;
            this.oncomplete?.();
        });
    }
}

class FakeObjectStore {
    constructor(transaction) {
        this.transaction = transaction;
        this.store = transaction.store;
    }

    key(record) {
        const {keyPath} = this.store;
        return JSON.stringify(Array.isArray(keyPath) ? keyPath.map(path => record[path]) : record[keyPath]);
    }

    request(compute) {
        const request = {};
        this.transaction.schedule(() => {
            request.result = compute();
            request.onsuccess?.();
        });
        return request;
    }

    put(record) {
        if (this.transaction.mode !== 'readwrite') throw new Error('The transaction is read-only');
        const copy = structuredClone(record);
        return this.request(() => this.store.records.set(this.key(copy), copy) && undefined);
    }

    get(key) {
        return this.request(() => structuredClone(this.store.records.get(JSON.stringify(key))));
    }

    getAll(range) {
        return this.request(() => [...this.store.records.values()]
            .filter(record => record.conversationId === range.lower[0] && range.upper[0] === range.lower[0] && Array.isArray(range.upper[1]))
            .sort((first, second) => first.id.localeCompare(second.id))
            .map(record => structuredClone(record)));
    }

    index(name) {
        const path = this.store.indexes.get(name);
        return {
            openCursor: range => {
                const request = {};
                const matching = [...this.store.records.values()]
                    .filter(record => (range.upperOpen ? record[path] < range.upper : record[path] <= range.upper))
                    .sort((first, second) => first[path] - second[path]);
                let position = 0;
                const step = () => this.transaction.schedule(() => {
                    const record = matching[position++];
                    request.result = record ? {value: record, delete: () => this.store.records.delete(this.key(record)), continue: step} : null;
                    request.onsuccess?.();
                });
                step();
                return request;
            },
        };
    }
}

class FakeIndexedDB {
    constructor() {
        this.databases = new Map();
        this.connections = [];
    }

    open(name, version) {
        const request = {};
        setImmediate(() => {
            let database = this.databases.get(name);
            const upgrade = !database || database.version < version;
            if (!database) {
                database = {version, stores: new Map()};
                this.databases.set(name, database);
            }
            database.version = version;
            request.result = new FakeConnection(database);
            this.connections.push(request.result);
            if (upgrade) request.onupgradeneeded?.();
            request.onsuccess?.();
        });
        return request;
    }

    seed(records) {
        const store = {keyPath: ['conversationId', 'id'], indexes: new Map([['keptAt', 'keptAt']]), records: new Map()};
        this.databases.set(KEPT_DATABASE, {version: 1, stores: new Map([[KEPT_STORE, store]])});
        records.forEach(record => store.records.set(JSON.stringify([record.conversationId, record.id]), record));
    }

    images() {
        const store = this.databases.get(KEPT_DATABASE)?.stores.get('images');
        return store ? [...store.records.values()].sort((first, second) => first.url.localeCompare(second.url)) : [];
    }

    seedImages(images) {
        const store = {keyPath: 'url', indexes: new Map([['keptAt', 'keptAt']]), records: new Map()};
        this.databases.get(KEPT_DATABASE).stores.set('images', store);
        this.databases.get(KEPT_DATABASE).version = 2;
        images.forEach(image => store.records.set(JSON.stringify(image.url), image));
    }

    records() {
        const store = this.databases.get(KEPT_DATABASE)?.stores.get(KEPT_STORE);
        return store ? [...store.records.values()].sort((first, second) => `${first.conversationId} ${first.id}`.localeCompare(`${second.conversationId} ${second.id}`)) : [];
    }
}

function keptMessage(conversationId, id, extra = {}) {
    return {conversationId, id, messagetype: 'RichText/Html', content: `<p>${id}</p>`, imdisplayname: 'Alice', keptAt: NOW_MS - DAY_MS, ...extra};
}

function environment({
    credentials = VALID_TOKENS, regions = [CHAT_SERVICE], conversations = DEFAULT_CONVERSATIONS, graph = {}, routes = {},
    elements = [], title = null, documentTitle = 'Chat | Teams', clipboardError = null, storage = [], cookie = '', themeVariables = {},
} = {}) {
    const entries = [
        ...credentials.map((credential, index) => [`credential-${index}`, JSON.stringify(credential)]),
        ...storage,
        ...regions.map((region, index) => [`tmp.auth.v1.user-${index}.Discover.DISCOVER-REGION-GTM`, JSON.stringify({item: {chatServiceAfd: region}})]),
        ['broken', 'not json'],
        ['flag', 'true'],
    ];
    const requests = [];
    const writes = [];
    const listeners = [];
    const removed = [];
    const timers = [];
    const blobs = [];
    const revoked = [];
    const copied = [];
    const observers = [];
    const warnings = [];
    const indexedDB = new FakeIndexedDB();
    const graphObjects = {[ME_URL]: found({id: 'me', displayName: 'Eric Blanquer'}), ...graph};
    const allRoutes = {
        [`POST ${GRAPH}/$batch`]: (url, init) => jsonResponse(200, {
            responses: JSON.parse(init.body).requests.map(request => ({
                id: request.id, ...(graphObjects[request.url] || {status: 404, body: {error: {code: 'NotFound'}}}),
            })),
        }),
        ...Object.fromEntries(conversations.map(item => [`GET ${conversationUrl(item.id)}`, jsonResponse(200, item)])),
        ...routes,
    };
    const window = {
        innerWidth: VIEWPORT_WIDTH,
        innerHeight: VIEWPORT_HEIGHT,
        addEventListener: (type, listener, capture) => listeners.push({type, listener, capture}),
        removeEventListener: (type, listener, capture) => removed.push({type, listener, capture}),
    };
    const context = {
        window,
        localStorage: {
            length: entries.length,
            key: index => entries[index][0],
            getItem: key => (entries.find(entry => entry[0] === key) || [])[1] ?? null,
            setItem: (...args) => writes.push(args),
            removeItem: key => writes.push([key, null]),
        },
        document: {
            cookie,
            title: documentTitle,
            activeElement: null,
            querySelectorAll: selector => (selector === '[data-track-thread-id]' ? elements : context.document.body.querySelectorAll(selector)),
            querySelector: selector => (selector === '[data-tid="chat-title"]' ? title : context.document.body.querySelector(selector)),
            createElement: tag => new FakeElement(context.document, tag),
            createElementNS: (namespace, tag) => new FakeElement(context.document, tag),
            getElementById: id => [...context.document.head.descendants(), ...context.document.body.descendants()].find(node => node.id === id) || null,
        },
        navigator: {
            clipboard: {
                writeText: async text => {
                    if (clipboardError) throw new Error(clipboardError);
                    copied.push(text);
                },
            },
        },
        MutationObserver: class extends FakeMutationObserver {
            constructor(callback) {
                super(callback);
                observers.push(this);
            }
        },
        Node: {ELEMENT_NODE},
        getComputedStyle: element => ({
            backgroundColor: element.backgroundColor ?? 'rgba(0, 0, 0, 0)',
            getPropertyValue: name => (String(element.className || '').split(' ').includes('fui-FluentProvider') ? themeVariables[name] ?? '' : ''),
        }),
        KeyboardEvent: class {
            constructor(type, init) {
                Object.assign(this, {type}, init);
            }
        },
        setTimeout: (callback, delay) => timers.push({callback, delay}),
        clearTimeout: id => {
            timers[id - 1] = null;
        },
        Blob: class {
            constructor(parts, options) {
                blobs.push({content: parts.join(''), type: options.type});
            }
        },
        URL: {
            createObjectURL: () => `blob:preview-${blobs.length}`,
            revokeObjectURL: url => revoked.push(url),
        },
        fetch: async (url, init = {}) => {
            requests.push({url, method: init.method || 'GET', headers: init.headers, body: init.body});
            const route = allRoutes[`${init.method || 'GET'} ${url.split('?')[0]}`];
            if (!route) throw new Error(`Unexpected request ${init.method} ${url}`);
            return typeof route === 'function' ? route(url, init) : route;
        },
        indexedDB,
        IDBKeyRange: {upperBound: (upper, upperOpen = false) => ({upper, upperOpen}), bound: (lower, upper) => ({lower, upper})},
        console: {warn: message => warnings.push(message)},
        URLSearchParams, TextEncoder, TextDecoder, crypto, Date, btoa, atob,
    };
    context.Date = class extends Date {
        static now() {
            return NOW_SECONDS * 1000;
        }
    };
    context.document.body = new FakeElement(context.document, 'body');
    context.document.head = new FakeElement(context.document, 'head');
    vm.createContext(context);
    const teamsGraph = vm.runInContext(source, context);
    const dialog = () => context.document.getElementById(DIALOG_ID);
    return {
        teamsGraph, requests, writes, window, listeners, removed, timers, blobs, revoked, copied, observers, warnings, document: context.document, dialog, indexedDB,
        button: label => dialog().descendants().find(node => node.tagName === 'BUTTON' && node.textContent === label),
        frame: () => dialog().descendants().find(node => node.tagName === 'IFRAME'),
        texts: () => dialog().descendants().filter(node => node.tagName === 'P' && !node.hidden).map(node => node.textContent),
        expire: () => timers.filter(Boolean).forEach(timer => timer.callback()),
        press: event => listeners.filter(entry => entry.type === 'keydown').forEach(entry => entry.listener({key: 'Enter', ...event})),
        fire: (type, event) => listeners.filter(entry => entry.type === type).forEach(entry => entry.listener(event)),
        reinstall: () => vm.runInContext(source, context),
        setDisplayed: (newElements, newTitle) => {
            elements = newElements;
            title = newTitle;
        },
    };
}

function plain(value) {
    return JSON.parse(JSON.stringify(value));
}

function confirmInTeams(env) {
    env.button('Envoyer').dispatch('click', {isTrusted: true});
}

async function whenDialogShown(env, sending, decide) {
    let settled = false;
    sending.then(() => {
        settled = true;
    });
    for (let tick = 0; tick < 200 && !settled && !env.dialog(); tick++) await new Promise(resolve => setImmediate(resolve));
    if (!settled && env.dialog()) await decide(env);
    return sending;
}

async function startSend(env, request) {
    const preview = await env.teamsGraph({...request, action: 'preview'});
    if (!preview.ok) return {preview};
    return {preview, sending: env.teamsGraph({...request, action: 'send', approval: preview.result.approval, htmlRules: HTML_RULES})};
}

async function approvedSend(env, request, decide = confirmInTeams) {
    const {preview, sending} = await startSend(env, request);
    return sending ? whenDialogShown(env, sending, decide) : preview;
}

function threadElement(id, type) {
    return {getAttribute: name => ({'data-track-thread-id': id, 'data-track-thread-type': type}[name] ?? null)};
}

function posts(env) {
    return env.requests.filter(request => request.method === 'POST' && !request.url.endsWith('/$batch') && !request.url.includes('login.'));
}

function postedBody(env) {
    return JSON.parse(posts(env)[0].body);
}

function batchedUrls(env) {
    return env.requests
        .filter(request => request.url.endsWith('/$batch'))
        .map(request => JSON.parse(request.body).requests.map(item => item.url));
}

test('sends HTML to a chat with the freshest cached tokens', async () => {
    const env = environment({
        credentials: [
            accessToken('older', NOW_SECONDS + 600),
            accessToken('fresh', NOW_SECONDS + 3600),
            accessToken('expiring', NOW_SECONDS + 30),
            accessToken('no-send-scope', NOW_SECONDS + 7200, 'https://graph.microsoft.com/User.Read'),
            chatToken('chat-older', NOW_SECONDS + 600),
            chatToken('chat-fresh', NOW_SECONDS + 3600),
            refreshToken(),
        ],
        routes: {[CHAT_MESSAGES]: jsonResponse(201, {id: '42', createdDateTime: 'date', body: {content: '<b>hi</b>'}})},
    });
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<b>hi</b>'});
    assert.deepEqual(plain(outcome), {
        ok: true,
        result: {
            kind: 'chat', conversationId: CHAT_ID, threadType: 'Chat', title: 'Projet',
            messageId: '42', createdDateTime: 'date', content: '<b>hi</b>', mentions: [],
        },
    });
    assert.equal(posts(env).length, 1);
    assert.equal(posts(env)[0].headers.Authorization, 'Bearer fresh');
    assert.deepEqual(postedBody(env), {body: {contentType: 'html', content: '<b>hi</b>'}});
    const chatServiceRequests = env.requests.filter(request => request.url.startsWith(CHAT_SERVICE));
    assert.ok(chatServiceRequests.length);
    assert.ok(chatServiceRequests.every(request => request.headers.Authorization === 'Bearer chat-fresh'));
});

test('refreshes the Graph token without touching the Teams cache when cached tokens expire', async () => {
    const env = environment({
        credentials: [accessToken('expired', NOW_SECONDS + 60), chatToken(), refreshToken()],
        routes: {
            [TOKEN_URL]: jsonResponse(200, {access_token: 'refreshed', scope: SEND_SCOPES}),
            [CHAT_MESSAGES]: jsonResponse(201, {id: '43'}),
        },
    });
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'});
    assert.equal(outcome.ok, true, outcome.error);
    const refresh = Object.fromEntries(env.requests[0].body);
    assert.equal(refresh.grant_type, 'refresh_token');
    assert.equal(refresh.refresh_token, 'refresh-secret');
    assert.equal(refresh.client_id, 'teams-client');
    assert.match(refresh.scope, /^https:\/\/graph\.microsoft\.com\/\.default /);
    assert.equal(posts(env)[0].headers.Authorization, 'Bearer refreshed');
    assert.deepEqual(env.writes, []);
});

test('refreshes the chat service token with its own scope', async () => {
    const env = environment({
        credentials: [accessToken('graph-token', NOW_SECONDS + 3600), chatToken('expired', NOW_SECONDS + 60), refreshToken()],
        routes: {[TOKEN_URL]: jsonResponse(200, {access_token: 'chat-refreshed', scope: CHAT_SCOPES})},
    });
    const outcome = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: 'hi'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.match(Object.fromEntries(env.requests[0].body).scope, /^https:\/\/ic3\.teams\.office\.com\/\.default /);
    assert.equal(env.requests.find(request => request.url.startsWith(CHAT_SERVICE)).headers.Authorization, 'Bearer chat-refreshed');
});

test('refreshes the Graph token with the refresh token MSAL encrypts in the Teams cache', async () => {
    const env = environment({
        credentials: [accessToken('expired', NOW_SECONDS + 60), chatToken()],
        storage: [await encryptedRefreshToken()],
        cookie: encryptionCookie(),
        routes: {[TOKEN_URL]: jsonResponse(200, {access_token: 'refreshed', scope: SEND_SCOPES})},
    });
    const outcome = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: 'hi'});
    assert.equal(outcome.ok, true, outcome.error);
    const refresh = Object.fromEntries(env.requests[0].body);
    assert.equal(refresh.refresh_token, 'refresh-secret');
    assert.equal(refresh.client_id, 'teams-client');
    assert.deepEqual(env.writes, []);
});

test('ignores the encrypted refresh tokens of another cache key, as MSAL does', async () => {
    const env = environment({
        credentials: [accessToken('expired', NOW_SECONDS + 60), chatToken()],
        storage: [await encryptedRefreshToken('previous-key-id')],
        cookie: encryptionCookie(),
    });
    const outcome = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: 'hi'});
    assert.deepEqual({...outcome}, {ok: false, error: 'No valid Graph token is cached and 0 Teams refresh tokens were found'});
    assert.equal(env.requests.length, 0);
});

test('reports an encrypted Teams cache it cannot decrypt', async () => {
    const storage = [await encryptedRefreshToken()];
    const missing = await environment({storage}).teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.deepEqual({...missing}, {ok: false, error: 'The Teams token cache is encrypted but its key cookie is missing'});
    const wrongKey = await environment({storage, cookie: encryptionCookie(new Uint8Array(32))}).teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.deepEqual({...wrongKey}, {ok: false, error: 'A Teams token cache entry cannot be decrypted with the key cookie'});
});

test('reports a refresh failure without leaking token values', async () => {
    const env = environment({credentials: [refreshToken()], routes: {[TOKEN_URL]: jsonResponse(400, {error: 'invalid_grant'})}});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'});
    assert.deepEqual({...outcome}, {ok: false, error: 'Graph token refresh failed with HTTP 400 invalid_grant'});
});

test('rejects refreshed tokens that lack the required scopes', async () => {
    const graphEnv = environment({
        credentials: [refreshToken()],
        routes: {[TOKEN_URL]: jsonResponse(200, {access_token: 'read-only', scope: 'https://graph.microsoft.com/User.Read'})},
    });
    const graphOutcome = await approvedSend(graphEnv, {conversationId: CHAT_ID, html: 'hi'});
    assert.deepEqual({...graphOutcome}, {ok: false, error: 'The refreshed Graph token cannot send Teams messages'});
    assert.equal(graphEnv.requests.length, 1);
    const chatEnv = environment({
        credentials: [accessToken('graph-token', NOW_SECONDS + 3600), refreshToken()],
        routes: {[TOKEN_URL]: jsonResponse(200, {access_token: 'other', scope: SEND_SCOPES})},
    });
    const chatOutcome = await chatEnv.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.deepEqual({...chatOutcome}, {ok: false, error: 'The refreshed Teams chat service token cannot read conversations'});
});

test('refuses to choose between several cached accounts', async () => {
    const env = environment({
        credentials: [accessToken('first', NOW_SECONDS + 3600), accessToken('second', NOW_SECONDS + 3600, SEND_SCOPES, 'other.tenant')],
    });
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'});
    assert.equal(outcome.ok, false);
    assert.match(outcome.error, /Several Teams accounts/);
    assert.equal(env.requests.length, 0);
});

test('requires exactly one cached chat service region', async () => {
    const missing = await environment({regions: []}).teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(missing.error, 'The Teams chat service region is not cached');
    const several = await environment({regions: [CHAT_SERVICE, 'https://other.example']}).teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(several.error, 'Several Teams chat service regions are cached');
});

test('posts to a channel with the team given by the chat service', async () => {
    const env = environment({
        graph: {
            '/teams/team-x?$select=displayName': found({displayName: 'Infinity'}),
            [`/teams/team-x/channels/${encodeURIComponent(CHANNEL_ID)}?$select=displayName`]: found({displayName: 'Général'}),
        },
        routes: {[`POST ${CHANNEL_PATH}/messages`]: jsonResponse(201, {id: '44'})},
    });
    const outcome = await approvedSend(env, {conversationId: CHANNEL_ID, html: 'hi'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.kind, 'channel');
    assert.equal(outcome.result.teamId, 'team-x');
    assert.equal(outcome.result.title, 'Infinity > Général');
    assert.equal(outcome.result.messageId, '44');
});

test('replies inside a channel post', async () => {
    const env = environment({routes: {[`POST ${CHANNEL_PATH}/messages/123/replies`]: jsonResponse(201, {id: '45'})}});
    const outcome = await approvedSend(env, {conversationId: CHANNEL_ID, replyTo: '123', html: 'hi'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.replyTo, '123');
    assert.equal(outcome.result.messageId, '45');
});

test('refuses replies outside channels and channels without a team', async () => {
    const chat = await environment().teamsGraph({action: 'preview', conversationId: CHAT_ID, replyTo: '123', html: 'hi'});
    assert.equal(chat.error, 'Replies are only supported in channel posts');
    const env = environment({conversations: [conversation(CHANNEL_ID, {topic: 'General'})]});
    const orphan = await env.teamsGraph({action: 'preview', conversationId: CHANNEL_ID, html: 'hi'});
    assert.equal(orphan.error, `The team of channel ${CHANNEL_ID} is unknown`);
    assert.equal(posts(env).length, 0);
});

test('surfaces service errors with their code and message', async () => {
    const graphEnv = environment({routes: {[CHAT_MESSAGES]: jsonResponse(403, {error: {code: 'Forbidden', message: 'Denied'}})}});
    const graphOutcome = await approvedSend(graphEnv, {conversationId: CHAT_ID, html: 'hi'});
    assert.equal(graphOutcome.ok, false);
    assert.match(graphOutcome.error, /^Graph POST .*\/messages failed with HTTP 403 Forbidden: Denied$/);
    const chatEnv = environment({conversations: [], routes: {[`GET ${conversationUrl(CHAT_ID)}`]: jsonResponse(404, {message: 'Not found'})}});
    const chatOutcome = await chatEnv.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.match(chatOutcome.error, /^Teams chat service GET .* failed with HTTP 404: Not found$/);
});

test('rejects an empty message before any request', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: ''});
    assert.deepEqual({...outcome}, {ok: false, error: 'The message is empty'});
    assert.equal(env.requests.length, 0);
});

test('describes the displayed conversation when no request was captured', async () => {
    const env = environment({
        elements: [threadElement('', null), threadElement(CHAT_ID, 'OneOnOneChat'), threadElement(CHAT_ID, 'OneOnOneChat')],
        title: {innerText: '  Alice  \nExterne'},
    });
    const outcome = await env.teamsGraph({action: 'current'});
    assert.deepEqual(plain(outcome), {
        ok: true, result: {source: 'display', kind: 'chat', conversationId: CHAT_ID, threadType: 'OneOnOneChat', title: 'Alice'},
    });
});

test('falls back to the document title and flags channels', async () => {
    const env = environment({elements: [threadElement(CHANNEL_ID, 'Channel')], documentTitle: 'General | Team'});
    const outcome = await env.teamsGraph({action: 'current'});
    assert.equal(outcome.result.kind, 'channel');
    assert.equal(outcome.result.title, 'General | Team');
});

test('refuses ambiguous or missing displayed conversations', async () => {
    const missing = await environment().teamsGraph({action: 'current'});
    assert.equal(missing.error, 'No Teams conversation with a compose box is displayed');
    const several = await environment({elements: [threadElement(CHAT_ID), threadElement(CHANNEL_ID)]}).teamsGraph({action: 'current'});
    assert.equal(several.error, `Several Teams conversations are displayed: ${CHAT_ID}, ${CHANNEL_ID}`);
});

test('describes the conversation of an assistant session through the chat service, whatever is displayed', async () => {
    const env = environment({elements: [threadElement(CHANNEL_ID, 'Channel')], title: {innerText: 'Général'}});
    env.press({target: terminalTarget()});
    const outcome = await env.teamsGraph({action: 'current', conversationId: CHAT_ID});
    assert.deepEqual(plain(outcome), {
        ok: true, result: {source: 'session', kind: 'chat', conversationId: CHAT_ID, threadType: 'Chat', title: 'Projet'},
    });
    const missing = environment({conversations: [], routes: {[`GET ${conversationUrl(CHAT_ID)}`]: jsonResponse(404, {message: 'Not found'})}});
    const unknown = await missing.teamsGraph({action: 'current', conversationId: CHAT_ID});
    assert.match(unknown.error, /^Teams chat service GET .* failed with HTTP 404: Not found$/);
});

test('exposes the displayed conversation to the assistant terminals', () => {
    const env = environment({elements: [threadElement(CHAT_ID, 'GroupChat')], title: {innerText: 'Projet'}});
    assert.deepEqual(plain(env.window.__teamsAssistantDisplayedConversation()), {
        kind: 'chat', conversationId: CHAT_ID, threadType: 'GroupChat', title: 'Projet',
    });
    env.setDisplayed([], null);
    assert.throws(() => env.window.__teamsAssistantDisplayedConversation(), /^Error: No Teams conversation with a compose box is displayed$/);
});

function terminalTarget(inside = true) {
    return {closest: selector => (inside && selector === '[id$="-terminal-panel"]' ? {} : null)};
}

test('keeps the conversation displayed when the request was submitted', async () => {
    const env = environment({elements: [threadElement(CHAT_ID, 'GroupChat')], title: {innerText: 'Projet'}});
    env.press({target: terminalTarget()});
    env.setDisplayed([threadElement(CHANNEL_ID, 'Channel')], {innerText: 'Général'});
    env.press({target: terminalTarget(), shiftKey: true});
    env.press({target: terminalTarget(false)});
    env.press({key: 'a', target: terminalTarget()});
    env.press({target: terminalTarget(), isComposing: true});
    const outcome = await env.teamsGraph({action: 'current'});
    assert.deepEqual(plain(outcome.result), {
        source: 'prompt', capturedAt: new Date(NOW_SECONDS * 1000).toISOString(),
        kind: 'chat', conversationId: CHAT_ID, threadType: 'GroupChat', title: 'Projet',
        displayedNow: {conversationId: CHANNEL_ID, title: 'Général'},
    });
});

test('omits the displayed conversation when it is the captured one and flags an empty view', async () => {
    const env = environment({elements: [threadElement(CHAT_ID, 'GroupChat')], title: {innerText: 'Projet'}});
    env.press({target: terminalTarget()});
    assert.equal('displayedNow' in (await env.teamsGraph({action: 'current'})).result, false);
    env.setDisplayed([], null);
    assert.equal((await env.teamsGraph({action: 'current'})).result.displayedNow, null);
});

test('reports a request submitted while no conversation was displayed', async () => {
    const env = environment();
    env.press({target: terminalTarget()});
    env.setDisplayed([threadElement(CHAT_ID, 'GroupChat')], {innerText: 'Projet'});
    const outcome = await env.teamsGraph({action: 'current'});
    assert.equal(outcome.error, 'No Teams conversation was identified when the request was submitted at ' +
        new Date(NOW_SECONDS * 1000).toISOString() + ': No Teams conversation with a compose box is displayed');
});

test('replaces the previous capture listener on every evaluation', async () => {
    const env = environment();
    const prompt = env.listeners.filter(entry => entry.listener === env.window.__teamsAssistantPromptHandler);
    assert.deepEqual(prompt.map(entry => [entry.type, entry.capture]), [['keydown', true]]);
    assert.deepEqual(env.removed, []);
    vm.runInContext(source, vm.createContext(Object.assign(Object.create(null), {
        window: env.window, document: env.document, localStorage: {length: 0, getItem: () => null}, Date, MutationObserver: FakeMutationObserver,
    })));
    assert.equal(env.removed.filter(entry => entry.listener === prompt[0].listener).length, 1);
    assert.deepEqual(env.listeners.filter(entry => entry.listener === env.window.__teamsAssistantPromptHandler).map(entry => entry.type), ['keydown']);
    assert.notEqual(env.window.__teamsAssistantPromptHandler, prompt[0].listener);
});

const MESSAGE_ID = '1795016344300';
const LINK_LABEL = 'Copier le lien pour Claude';
const LINK_TID = 'message-actions-assistant-link';
const COPY_LINK_TID = 'message-actions-copy-link';
const SAVE_TID = 'message-actions-save';
const MORE_ID = 'menur24r';

function fakeElement(env, tag, attributes = {}, className = '') {
    const node = env.document.createElement(tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    node.className = className;
    return node;
}

function messageActions(env, surfaceId = `${MESSAGE_ID}-popover-surface`, props = {convId: CHAT_ID}) {
    const surface = fakeElement(env, 'div', {'data-tid': 'message-actions-container'});
    surface.id = surfaceId;
    surface.__reactFiber$test = {memoizedProps: {}, return: {memoizedProps: props, return: null}};
    const more = fakeElement(env, 'a', {'data-tid': 'message-actions-more'}, 'fui-Button r1f29ykk');
    more.id = MORE_ID;
    surface.append(more);
    env.document.body.append(surface);
    env.window.__teamsAssistantMessageLinkObserver.added(surface);
    return {surface, more};
}

function menuItem(env, tid) {
    const item = fakeElement(env, 'div', {role: 'menuitem', 'data-tid': tid}, 'fui-MenuItem rfoezjv');
    const content = fakeElement(env, 'span', {}, 'fui-MenuItem__content r1ls86vo');
    content.textContent = tid;
    item.append(fakeElement(env, 'span', {}, 'fui-MenuItem__icon ro9koqv'), content);
    return item;
}

function openMenu(env, triggerId = MORE_ID, tids = [COPY_LINK_TID, SAVE_TID]) {
    const popover = fakeElement(env, 'div', {}, 'fui-MenuPopover');
    const menu = fakeElement(env, 'div', {role: 'menu', 'aria-labelledby': triggerId});
    menu.append(...tids.map(tid => menuItem(env, tid)));
    popover.append(menu);
    env.document.body.append(popover);
    env.window.__teamsAssistantMessageLinkObserver.added(popover);
    return menu;
}

function linkItems(root) {
    return root.querySelectorAll(`[data-tid="${LINK_TID}"]`);
}

function menuTids(menu) {
    return menu.children.map(item => item.getAttribute('data-tid'));
}

function menuLink(env, surfaceId, props) {
    messageActions(env, surfaceId, props);
    return linkItems(openMenu(env))[0];
}

async function clickLink(item) {
    const event = {defaultPrevented: false, propagationStopped: false, currentTarget: item};
    event.preventDefault = () => { event.defaultPrevented = true; };
    event.stopPropagation = () => { event.propagationStopped = true; };
    await Promise.all(item.listeners.click.map(listener => listener(event)));
    return event;
}

function linkState(item) {
    return {text: item.querySelector('.fui-MenuItem__content').textContent, title: item.title, icon: item.querySelector('path').getAttribute('d')};
}

test('adds one link item after the copy link of each message menu', () => {
    const env = environment();
    const observer = env.window.__teamsAssistantMessageLinkObserver;
    assert.equal(observer.target, env.document.body);
    assert.deepEqual(plain(observer.options), {childList: true, subtree: true});
    messageActions(env);
    const menu = openMenu(env);
    assert.deepEqual(menuTids(menu), [COPY_LINK_TID, LINK_TID, SAVE_TID]);
    const item = linkItems(menu)[0];
    assert.equal(item.getAttribute('role'), 'menuitem');
    assert.equal(item.getAttribute('tabindex'), '0');
    assert.equal(item.className, 'fui-MenuItem rfoezjv');
    assert.deepEqual(item.children.map(part => part.className), ['fui-MenuItem__icon ro9koqv', 'fui-MenuItem__content r1ls86vo']);
    assert.deepEqual([linkState(item).text, linkState(item).title], [LINK_LABEL, LINK_LABEL]);
    assert.match(linkState(item).icon, /^M/);
    observer.added(item);
    observer.added(menu.parent);
    assert.equal(linkItems(menu).length, 1);
});

test('puts the link item first when the menu has no copy link and fills a menu populated later', () => {
    const env = environment();
    messageActions(env);
    assert.deepEqual(menuTids(openMenu(env, MORE_ID, [SAVE_TID])), [LINK_TID, SAVE_TID]);
    const empty = openMenu(env, MORE_ID, []);
    assert.equal(linkItems(empty).length, 0);
    const save = menuItem(env, SAVE_TID);
    empty.append(save);
    env.window.__teamsAssistantMessageLinkObserver.added(save);
    assert.deepEqual(menuTids(empty), [LINK_TID, SAVE_TID]);
});

test('leaves alone the menus that do not belong to a message toolbar', () => {
    const env = environment();
    const reminder = fakeElement(env, 'div', {role: 'menuitem'});
    reminder.id = 'reminder-menu';
    const elsewhere = fakeElement(env, 'a', {'data-tid': 'message-actions-more'});
    elsewhere.id = 'other-more';
    env.document.body.append(reminder, elsewhere);
    assert.equal(linkItems(openMenu(env, 'reminder-menu')).length, 0);
    assert.equal(linkItems(openMenu(env, 'other-more')).length, 0);
    assert.equal(linkItems(openMenu(env, 'missing')).length, 0);
});

test('copies the command that reads the message of the menu, then closes the menu', async () => {
    const env = environment();
    const item = menuLink(env);
    const initial = linkState(item);
    const event = await clickLink(item);
    assert.equal(event.defaultPrevented && event.propagationStopped, true);
    assert.deepEqual(env.copied, [`python3 '__TEAMS_GRAPH_SCRIPT__' read '${CHAT_ID}' --message ${MESSAGE_ID}`]);
    assert.deepEqual([linkState(item).text, linkState(item).title], ['Lien copié', 'Lien copié']);
    assert.notEqual(linkState(item).icon, initial.icon);
    assert.deepEqual(env.timers.map(timer => timer.delay), [600]);
    assert.equal(item.events, undefined);
    env.expire();
    assert.deepEqual(plain(item.events), [{type: 'keydown', key: 'Escape', bubbles: true}]);
    assert.equal(env.copied.length, 1);
});

test('copies the command from the keyboard with Enter or Space only', async () => {
    const env = environment();
    const item = menuLink(env);
    const press = async key => {
        const event = {key, currentTarget: item, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}};
        item.listeners.keydown.forEach(listener => listener(event));
        await new Promise(setImmediate);
        return event.prevented;
    };
    assert.equal(await press('ArrowDown'), false);
    assert.deepEqual(env.copied, []);
    assert.equal(await press('Enter'), true);
    assert.equal(await press(' '), true);
    assert.equal(env.copied.length, 2);
});

test('falls back to the displayed conversation and quotes it for the shell', async () => {
    const conversationId = "19:it's@thread.v2";
    const env = environment({elements: [threadElement(conversationId, 'Chat')]});
    await clickLink(menuLink(env, `${MESSAGE_ID}-popover-surface`, {convId: 'not-a-thread'}));
    assert.deepEqual(env.copied, [`python3 '__TEAMS_GRAPH_SCRIPT__' read '19:it'\\''s@thread.v2' --message ${MESSAGE_ID}`]);
});

test('shows in the menu why the link could not be copied', async () => {
    const failures = [
        [environment(), 'menu-popover-surface', {convId: CHAT_ID}, 'message introuvable'],
        [environment(), `${MESSAGE_ID}-popover-surface`, {}, 'No Teams conversation with a compose box is displayed'],
        [environment({clipboardError: 'Document is not focused.'}), `${MESSAGE_ID}-popover-surface`, {convId: CHAT_ID}, 'Document is not focused.'],
    ];
    for (const [env, surfaceId, props, reason] of failures) {
        const item = menuLink(env, surfaceId, props);
        await clickLink(item);
        assert.deepEqual([linkState(item).text, linkState(item).title], [`Copie impossible\u00A0: ${reason}`, `Copie impossible\u00A0: ${reason}`]);
        assert.deepEqual(env.copied, []);
        assert.deepEqual(env.timers, []);
    }
    const env = environment();
    const {surface} = messageActions(env);
    const item = linkItems(openMenu(env))[0];
    surface.remove();
    await clickLink(item);
    assert.equal(linkState(item).text, 'Copie impossible\u00A0: message introuvable');
});

test('replaces the previous message link observer and equips open menus on every evaluation', () => {
    const env = environment();
    const previous = env.window.__teamsAssistantMessageLinkObserver;
    const previousDeleted = env.window.__teamsAssistantDeletedMessages.observer;
    messageActions(env);
    const menu = openMenu(env);
    linkItems(menu)[0].remove();
    const observers = [];
    vm.runInContext(source, vm.createContext(Object.assign(Object.create(null), {
        window: env.window, document: env.document, localStorage: {length: 0, getItem: () => null}, Date, Node: {ELEMENT_NODE},
        MutationObserver: class extends FakeMutationObserver {
            constructor(callback) {
                super(callback);
                observers.push(this);
            }
        },
    })));
    assert.equal(previous.disconnected, true);
    assert.equal(env.window.__teamsAssistantMessageLinkObserver, observers[0]);
    assert.equal(previousDeleted.disconnected, true);
    assert.equal(env.window.__teamsAssistantDeletedMessages.observer, observers[1]);
    assert.equal(observers[1].target, env.document.body);
    assert.deepEqual(plain(observers[1].options), {childList: true, subtree: true});
    assert.deepEqual(menuTids(menu), [COPY_LINK_TID, LINK_TID, SAVE_TID]);
});

const TOOLTIP_ID = 'teams-assistant-message-tooltip';
const DARK_THEME = {
    '--colorNeutralBackground1': '#292929', '--colorNeutralForeground1': '#ffffff', '--colorNeutralForeground3': '#adadad',
    '--colorNeutralBackground3': '#1f1f1f', '--colorNeutralStroke1': '#666666', '--colorBrandForeground1': '#7f85f5',
    '--shadow16': '0 8px 16px rgba(0,0,0,0.28)', '--borderRadiusMedium': '4px', '--fontFamilyBase': '"Segoe UI", sans-serif',
};
const FULL_HTML = '<p>Depuis ton commit <code>262c979</code>, les jobs échouent.</p><p>Suite du message</p>';
const COMPOSE_TIME = '2026-12-09T16:05:07.353Z';

function lastUserMessage(content = FULL_HTML, messagetype = 'RichText/Html') {
    return {lastMessage: {id: '1796832307353', messagetype, content, imdisplayname: 'Maxime Milland', composetime: COMPOSE_TIME}};
}

function tooltipEnvironment({message = lastUserMessage(), routes = {}, themeVariables = DARK_THEME} = {}) {
    return environment({conversations: [conversation(CHAT_ID, {}, message)], routes, themeVariables});
}

function chatRow(env, text = 'Depuis ton commit 262c979, les jobs\u2026', conversationId = CHAT_ID) {
    const provider = fakeElement(env, 'div', {}, 'fui-FluentProvider r1');
    const row = fakeElement(env, 'div', {}, 'fui-TreeItemLayout ryb8khq');
    row.rect = {left: 84, right: 452, top: 263, bottom: 315};
    const title = fakeElement(env, 'span');
    title.textContent = 'Maxime Milland';
    const preview = fakeElement(env, 'div', {}, '___1k8kirz');
    preview.id = `message-preview-chat-list-item_${conversationId}`;
    preview.textContent = text;
    row.append(title, preview);
    provider.append(row);
    env.document.body.append(provider);
    return {row, title, preview};
}

function tooltip(env) {
    return env.document.getElementById(TOOLTIP_ID);
}

function pendingTimers(env, delay) {
    return env.timers.filter(timer => timer && timer.delay === delay);
}

async function settle() {
    for (let tick = 0; tick < 20; tick++) await new Promise(resolve => setImmediate(resolve));
}

async function hover(env, target) {
    env.fire('mouseover', {target});
    const show = pendingTimers(env, 400).at(-1);
    env.timers[env.timers.indexOf(show)] = null;
    show.callback();
    await settle();
    return tooltip(env);
}

function loadFrame(env, shown, scrollHeight = 900, images = []) {
    const frame = shown.descendants().find(node => node.tagName === 'IFRAME');
    frame.contentDocument = {URL: frame.src, documentElement: {scrollHeight}, images, createTextNode: text => new FakeText(text)};
    Object.assign(shown, {offsetWidth: 440, offsetHeight: 650});
    frame.dispatch('load');
    return frame;
}

function leave(env, target) {
    env.fire('mouseover', {target});
    pendingTimers(env, 200).forEach(timer => {
        env.timers[env.timers.indexOf(timer)] = null;
        timer.callback();
    });
}

function chatReads(env) {
    return env.requests.filter(request => request.url.startsWith(conversationUrl(CHAT_ID)));
}

test('shows the full last message of a chat list conversation beside its row, in the Teams theme', async () => {
    const env = tooltipEnvironment();
    const {row, preview} = chatRow(env);
    env.fire('mouseover', {target: preview});
    assert.equal(pendingTimers(env, 400).length, 1);
    assert.deepEqual(env.requests, []);
    const shown = await hover(env, preview);
    assert.deepEqual(chatReads(env).map(request => [request.method, request.url, request.headers.Authorization]), [
        ['GET', `${conversationUrl(CHAT_ID)}?view=msnp24Equivalent`, 'Bearer chat-token'],
    ]);
    assert.equal(shown.getAttribute('role'), 'tooltip');
    assert.match(shown.style.cssText, /^position:fixed;.*width:440px;.*visibility:hidden;background:#292929;color:#ffffff;border:1px solid #666666;/);
    const time = new Date(COMPOSE_TIME).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'});
    assert.equal(shown.children[0].textContent, `Maxime Milland \u00B7 ${time}`);
    assert.match(shown.children[0].style.cssText, /color:#adadad;/);
    const frame = shown.children[1];
    assert.equal(frame.getAttribute('sandbox'), 'allow-same-origin');
    assert.equal(frame.getAttribute('tabindex'), '-1');
    assert.equal(frame.title, 'Message complet');
    assert.equal(frame.src, `blob:preview-${env.blobs.length}`);
    const page = env.blobs.at(-1).content;
    assert.match(page, /content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:\/\/statics\.teams\.cdn\.office\.net https:\/\/teams\.public\.onecdn\.static\.microsoft">/);
    assert.match(page, /body\{min-height:0;padding:0;background:#292929;color:#ffffff;font-family:"Segoe UI", sans-serif\}/);
    assert.match(page, /pre,codeblock\{background:#1f1f1f\}.*a,span\[itemtype\$="\/Mention"\]\{color:#7f85f5\}a\{pointer-events:none\}/);
    assert.ok(page.endsWith(`<body>${FULL_HTML}</body></html>`));
    assert.deepEqual(env.indexedDB.records(), [{
        conversationId: CHAT_ID, id: '1796832307353', keptAt: NOW_MS, messagetype: 'RichText/Html', content: FULL_HTML,
        imdisplayname: 'Maxime Milland', composetime: COMPOSE_TIME,
        versions: [{version: '1796832307353', time: COMPOSE_TIME, messagetype: 'RichText/Html', content: FULL_HTML}],
    }]);
    loadFrame(env, shown);
    assert.equal(frame.style.height, `${Math.floor(VIEWPORT_HEIGHT * 0.6)}px`);
    assert.deepEqual([shown.style.left, shown.style.top, shown.style.visibility], ['460px', '263px', 'visible']);
    row.rect = {left: 84, right: 1600, top: 600, bottom: 652};
    loadFrame(env, shown, 120);
    assert.deepEqual([frame.style.height, shown.style.left, shown.style.top], ['120px', `${VIEWPORT_WIDTH - 440 - 8}px`, `${VIEWPORT_HEIGHT - 650 - 8}px`]);
});

test('renders a plain text message with its line breaks and falls back to the light theme without Teams colors', async () => {
    const env = tooltipEnvironment({message: lastUserMessage('a < b\nsecond line', 'Text'), themeVariables: {'--colorNeutralBackground1': '#292929'}});
    const shown = await hover(env, chatRow(env).preview);
    const page = env.blobs.at(-1).content;
    assert.ok(page.endsWith('<body>a &lt; b<br>second line</body></html>'));
    assert.match(page, /body\{min-height:0;padding:0;background:#ffffff;color:#242424;/);
    assert.match(shown.style.cssText, /background:#ffffff;color:#242424;/);
});

test('writes the images that did not load as their text: emojis as they are, other images between brackets', async () => {
    const env = tooltipEnvironment();
    const shown = await hover(env, chatRow(env).preview);
    const paragraph = fakeElement(env, 'p');
    const image = (attributes, naturalWidth) => Object.assign(fakeElement(env, 'img', attributes), {naturalWidth});
    const images = [
        image({alt: '\u{1F602}', itemtype: 'http://schema.skype.com/Emoji'}, 0),
        image({alt: '\u{1F609}', itemtype: 'http://schema.skype.com/Emoji'}, 20),
        image({alt: 'image', itemtype: 'http://schema.skype.com/AMSImage'}, 0),
        image({}, 0),
    ];
    paragraph.append(new FakeText('Vu '), ...images);
    loadFrame(env, shown, 40, images.slice());
    assert.equal(paragraph.innerHTML, 'Vu \u{1F602}<img alt="\u{1F609}" itemtype="http://schema.skype.com/Emoji"></img>[image][image]');
});

test('shows the images Teams hosts, fetched with the chat service token, and their text when they cannot be shown', async () => {
    const hosted = id => `https://eu-api.asm.skype.com/v1/objects/0-weu-d13-${id}/views/imgo`;
    const env = tooltipEnvironment({routes: {
        [`GET ${hosted('a')}`]: imageResponse(200, 'image/png', [1, 2, 3]),
        [`GET ${hosted('b')}`]: imageResponse(404, 'application/json'),
        [`GET ${hosted('c')}`]: imageResponse(200, 'image/png', [4]),
    }});
    const shown = await hover(env, chatRow(env).preview);
    const paragraph = fakeElement(env, 'p');
    const image = id => Object.assign(fakeElement(env, 'img', {src: hosted(id), alt: 'image', itemtype: 'http://schema.skype.com/AMSImage'}), {naturalWidth: 0});
    const images = ['a', 'b', 'c'].map(image);
    paragraph.append(...images);
    const frame = loadFrame(env, shown, 40, images.slice());
    assert.equal(frame.style.height, '40px');
    await settle();
    assert.deepEqual(env.requests.filter(request => request.url.includes('.asm.skype.com')).map(request => [request.url, request.headers.Authorization]), [
        [hosted('a'), 'Bearer chat-token'], [hosted('b'), 'Bearer chat-token'], [hosted('c'), 'Bearer chat-token'],
    ]);
    assert.deepEqual([images[0].src, images[2].src], ['data:image/png;base64,AQID', 'data:image/png;base64,BA==']);
    assert.equal(paragraph.children[1].textContent, '[image]');
    frame.contentDocument.documentElement.scrollHeight = 120;
    images[0].dispatch('load');
    assert.equal(frame.style.height, '120px');
    images[2].dispatch('error');
    assert.equal(paragraph.innerHTML, `<img src="${hosted('a')}" alt="image" itemtype="http://schema.skype.com/AMSImage"></img>[image][image]`);
});

test('shows a complete preview too, and nothing for a last message that is not a user text', async () => {
    const complete = tooltipEnvironment({message: lastUserMessage('<p>ok</p>')});
    assert.notEqual(await hover(complete, chatRow(complete, 'Vous : ok').preview), null);
    const env = tooltipEnvironment({message: lastUserMessage('<URIObject/>', 'RichText/UriObject')});
    assert.equal(await hover(env, chatRow(env, 'Lien partagé').preview), null);
    assert.equal(chatReads(env).length, 1);
    const deleted = tooltipEnvironment({message: lastUserMessage('')});
    assert.equal(await hover(deleted, chatRow(deleted).preview), null);
    const outside = fakeElement(env, 'div', {}, 'fui-TreeItemLayout');
    env.document.body.append(outside);
    env.fire('mouseover', {target: outside});
    env.fire('mouseover', {target: {}});
    env.fire('mouseover', {target: null});
    assert.deepEqual(pendingTimers(env, 400), []);
});

function timeRow(env, time = '14:06', conversationId = CHAT_ID) {
    const provider = fakeElement(env, 'div', {}, 'fui-FluentProvider r1');
    const row = fakeElement(env, 'div', {}, 'fui-TreeItemLayout ryb8khq');
    row.rect = {left: 84, right: 452, top: 263, bottom: 315};
    const marker = fakeElement(env, 'div');
    marker.id = `time-chat-list-item_${conversationId}`;
    marker.textContent = time;
    row.append(marker);
    provider.append(row);
    env.document.body.append(provider);
    return {row, marker};
}

test('shows the text kept before the last message was deleted, beside a row that lost its preview', async () => {
    const env = tooltipEnvironment({message: lastUserMessage('')});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796832307353', {content: FULL_HTML, imdisplayname: 'Maxime Milland', composetime: COMPOSE_TIME})]);
    const {marker} = timeRow(env);
    const elsewhere = fakeElement(env, 'div');
    env.document.body.append(elsewhere);
    const shown = await hover(env, marker);
    const time = new Date(COMPOSE_TIME).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'});
    assert.equal(shown.children[0].textContent, `Message supprim\u00E9 \u00B7 Maxime Milland \u00B7 ${time}`);
    assert.ok(env.blobs.at(-1).content.endsWith(`<body>${FULL_HTML}</body></html>`));
    assert.equal(env.indexedDB.records().length, 1);
    leave(env, elsewhere);
    await hover(env, marker);
    assert.equal(chatReads(env).length, 1);
    leave(env, elsewhere);
    marker.textContent = '14:09';
    await hover(env, marker);
    assert.equal(chatReads(env).length, 2);
    assert.ok(env.indexedDB.connections.every(connection => connection.closed));
    const forgotten = tooltipEnvironment({message: lastUserMessage('')});
    assert.equal(await hover(forgotten, timeRow(forgotten).marker), null);
    const unnamed = tooltipEnvironment({message: {lastMessage: {messagetype: 'RichText/Html', content: ''}}});
    assert.equal(await hover(unnamed, timeRow(unnamed).marker), null);
});

test('keeps the tooltip while the pointer is on its row or on the tooltip, and hides it once the pointer has left', async () => {
    const env = tooltipEnvironment();
    const {row, title, preview} = chatRow(env);
    const shown = await hover(env, preview);
    const frame = loadFrame(env, shown);
    const elsewhere = fakeElement(env, 'div');
    env.document.body.append(elsewhere);
    env.fire('mouseover', {target: elsewhere});
    assert.equal(pendingTimers(env, 200).length, 1);
    env.fire('mouseover', {target: frame});
    assert.deepEqual(pendingTimers(env, 200), []);
    env.fire('mouseover', {target: elsewhere});
    env.fire('mouseover', {target: title});
    assert.deepEqual(pendingTimers(env, 200), []);
    assert.deepEqual(pendingTimers(env, 400), []);
    env.fire('mouseout', {target: title, relatedTarget: elsewhere});
    assert.deepEqual(pendingTimers(env, 200), []);
    env.fire('mouseout', {target: title, relatedTarget: null});
    assert.equal(pendingTimers(env, 200).length, 1);
    leave(env, elsewhere);
    assert.equal(tooltip(env), null);
    assert.deepEqual(env.revoked, [frame.src]);
    assert.equal(row.isConnected, true);
});

test('replaces the tooltip at once when the pointer moves to another row', async () => {
    const env = tooltipEnvironment();
    const first = chatRow(env);
    await hover(env, first.preview);
    const other = chatRow(env, 'Autre message', CHANNEL_ID);
    env.fire('mouseover', {target: other.preview});
    assert.equal(tooltip(env), null);
    assert.equal(pendingTimers(env, 400).length, 1);
    env.fire('mouseover', {target: first.title});
    assert.equal(pendingTimers(env, 400).length, 1);
    env.fire('mouseover', {target: first.preview});
    assert.equal(pendingTimers(env, 400).length, 1);
    await hover(env, first.preview);
    assert.equal(tooltip(env).parent, env.document.body);
    assert.equal(chatReads(env).length, 1);
});

test('reads the last message again only when the preview changes, and retries after a failure', async () => {
    let failing = true;
    const env = tooltipEnvironment({routes: {
        [`GET ${conversationUrl(CHAT_ID)}`]: () => (failing
            ? jsonResponse(503, {message: 'Service unavailable'})
            : jsonResponse(200, conversation(CHAT_ID, {}, lastUserMessage()))),
    }});
    const {preview} = chatRow(env);
    const elsewhere = fakeElement(env, 'div');
    env.document.body.append(elsewhere);
    const failed = await hover(env, preview);
    assert.match(failed.children[0].textContent, /^Message complet indisponible\u00A0: Teams chat service GET .* failed with HTTP 503: Service unavailable$/);
    assert.equal(failed.style.visibility, 'visible');
    leave(env, elsewhere);
    failing = false;
    await hover(env, preview);
    leave(env, elsewhere);
    await hover(env, preview);
    assert.equal(chatReads(env).length, 2);
    leave(env, elsewhere);
    preview.textContent = 'Nouveau message un peu trop long\u2026';
    await hover(env, preview);
    assert.equal(chatReads(env).length, 3);
});

test('hides the tooltip on a click, Escape or a scroll of its list, and keeps it hidden until the pointer leaves the row', async () => {
    const env = tooltipEnvironment();
    const {row, title, preview} = chatRow(env);
    const elsewhere = fakeElement(env, 'div');
    env.document.body.append(elsewhere);
    const shown = await hover(env, preview);
    env.fire('mousedown', {target: shown});
    assert.equal(tooltip(env), shown);
    env.fire('mousedown', {target: title});
    assert.equal(tooltip(env), null);
    env.fire('mouseover', {target: preview});
    assert.deepEqual(pendingTimers(env, 400), []);
    env.fire('mouseover', {target: elsewhere});
    await hover(env, preview);
    env.fire('keydown', {key: 'Enter'});
    assert.notEqual(tooltip(env), null);
    env.fire('keydown', {key: 'Escape'});
    assert.equal(tooltip(env), null);
    env.fire('mouseover', {target: title});
    assert.deepEqual(pendingTimers(env, 400), []);
    env.fire('mouseover', {target: elsewhere});
    await hover(env, preview);
    env.fire('scroll', {target: elsewhere});
    assert.notEqual(tooltip(env), null);
    env.fire('scroll', {target: row.parent});
    assert.equal(tooltip(env), null);
    env.fire('mouseover', {target: title});
    assert.equal(pendingTimers(env, 400).length, 1);
    env.fire('scroll', {target: env.document.body});
    assert.deepEqual(pendingTimers(env, 400), []);
});

test('drops a pending tooltip whose row left the list or the pointer before the message arrived', async () => {
    const env = tooltipEnvironment();
    const {row, preview} = chatRow(env);
    env.fire('mouseover', {target: preview});
    const show = pendingTimers(env, 400)[0];
    row.parent.remove();
    show.callback();
    await settle();
    assert.equal(tooltip(env), null);
    const other = chatRow(env);
    env.fire('mouseover', {target: other.preview});
    const late = pendingTimers(env, 400).at(-1);
    late.callback();
    env.fire('mouseout', {target: other.preview, relatedTarget: null});
    await settle();
    assert.equal(tooltip(env), null);
});

test('replaces the tooltip listeners on every evaluation and keeps the tooltip shown', async () => {
    const env = tooltipEnvironment();
    const {preview} = chatRow(env);
    const shown = await hover(env, preview);
    const state = env.window.__teamsAssistantMessageTooltip;
    const previous = Object.values(state.handlers);
    assert.deepEqual(Object.keys(state.handlers), ['mouseover', 'mouseout', 'mousedown', 'keydown', 'scroll']);
    assert.deepEqual(previous.map(handler => env.listeners.find(entry => entry.listener === handler).capture), [true, true, true, true, true]);
    const timers = [];
    vm.runInContext(source, vm.createContext(Object.assign(Object.create(null), {
        window: env.window, document: env.document, localStorage: {length: 0, getItem: () => null}, Date, Node: {ELEMENT_NODE}, MutationObserver: FakeMutationObserver,
        setTimeout: (callback, delay) => timers.push(delay), clearTimeout: () => {},
    })));
    assert.deepEqual(previous.map(handler => env.removed.filter(entry => entry.listener === handler).length), [1, 1, 1, 1, 1]);
    assert.equal(env.window.__teamsAssistantMessageTooltip, state);
    assert.notDeepEqual(Object.values(state.handlers), previous);
    assert.equal(tooltip(env), shown);
    env.fire('mouseover', {target: preview});
    assert.equal(tooltip(env), shown);
    assert.deepEqual(timers, []);
});

function member(userId, displayName, tenantId = 'tenant-id') {
    return {userId, displayName, tenantId};
}

function echoMessage(url, init) {
    const body = JSON.parse(init.body);
    return jsonResponse(201, {id: '50', body: body.body, mentions: body.mentions});
}

function mentionEnvironment(members, users = {}, extraRoutes = {}) {
    const routes = {[CHAT_MEMBERS]: jsonResponse(200, {value: members}), [CHAT_MESSAGES]: echoMessage, ...extraRoutes};
    for (const [userId, response] of Object.entries(users)) routes[`GET ${GRAPH}/users/${userId}`] = response;
    return environment({routes});
}

test('mentions a chat member by given name only', async () => {
    const env = mentionEnvironment(
        [member('me', 'Eric Blanquer​'), member('u-marie', 'Marie Boudet​', 'other-tenant')],
        {'u-marie': jsonResponse(200, {givenName: 'Marie​'})},
    );
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>Bonjour @Marie Boudet, merci</p>', mentions: ['Marie Boudet']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(postedBody(env), {
        body: {contentType: 'html', content: '<p>Bonjour <at id="0">Marie</at>, merci</p>'},
        mentions: [{
            id: 0, mentionText: 'Marie',
            mentioned: {user: {
                '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: 'u-marie', displayName: 'Marie Boudet',
                userIdentityType: 'aadUser', tenantId: 'other-tenant',
            }},
        }],
    });
    assert.deepEqual(plain(outcome.result.mentions), [{mentionText: 'Marie', userId: 'u-marie'}]);
});

test('matches mention names without case or accents and in any order', async () => {
    const env = mentionEnvironment([member('u-helene', 'Hélène Dupont')], {'u-helene': jsonResponse(200, {givenName: 'Hélène'})});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@DUPONT helene: ok', mentions: ['DUPONT helene']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(postedBody(env).body.content, '<at id="0">Hélène</at>: ok');
});

test('prefers the exact member name over a partial match', async () => {
    const env = mentionEnvironment(
        [member('u-anne', 'Marie Anne Boudet'), member('u-marie', 'Marie Boudet')],
        {'u-marie': jsonResponse(200, {givenName: 'Marie'})},
    );
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Marie Boudet', mentions: ['Marie Boudet']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(postedBody(env).mentions[0].mentioned.user.id, 'u-marie');
});

test('refuses an ambiguous mention without posting', async () => {
    const env = mentionEnvironment([member('u-1', 'Marie Anne Boudet'), member('u-2', 'Marie Boudet'), member(null, 'Marie Phone')]);
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Marie', mentions: ['Marie']});
    assert.deepEqual({...outcome}, {ok: false, error: 'Mention "Marie" matches several members: Marie Anne Boudet, Marie Boudet'});
    assert.equal(posts(env).length, 0);
});

test('refuses an unknown mention without posting', async () => {
    const env = mentionEnvironment([member('u-1', 'Marie Boudet')]);
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Paul', mentions: ['Paul']});
    assert.deepEqual({...outcome}, {ok: false, error: 'Mention "Paul" matches no member of the conversation'});
    assert.equal(posts(env).length, 0);
});

test('requires a placeholder for every mention before any request', async () => {
    const env = mentionEnvironment([member('u-1', 'Marie Boudet')]);
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Mariette @Marie Boudet', mentions: ['Marie', 'Marie Boudet']});
    assert.deepEqual({...outcome}, {ok: false, error: 'The message must contain @Marie where each mention goes'});
    assert.equal(env.requests.length, 0);
});

test('gives every occurrence its own mention id, longest names first', async () => {
    const env = mentionEnvironment(
        [member('u-marie', 'Marie Boudet'), member('u-marc', 'Marc Boudet')],
        {'u-marie': jsonResponse(200, {givenName: 'Marie'}), 'u-marc': jsonResponse(200, {givenName: 'Marc'})},
    );
    const outcome = await approvedSend(env, {
        conversationId: CHAT_ID, html: '@Marie Boudet, @Marc and @Marie Boudet', mentions: ['Marc', 'Marie Boudet', 'Marc'],
    });
    assert.equal(outcome.ok, true, outcome.error);
    const body = postedBody(env);
    assert.equal(body.body.content, '<at id="0">Marie</at>, <at id="1">Marc</at> and <at id="2">Marie</at>');
    assert.deepEqual(body.mentions.map(mention => [mention.id, mention.mentioned.user.id]), [[0, 'u-marie'], [1, 'u-marc'], [2, 'u-marie']]);
});

test('falls back to the display name when the user profile is unavailable', async () => {
    const env = mentionEnvironment(
        [member('u-guest', 'Dupont, Jean <Partner>'), member('u-ext', 'Anna Smith (External)')],
        {'u-guest': jsonResponse(404, {error: {code: 'Request_ResourceNotFound'}}), 'u-ext': jsonResponse(403, {})},
    );
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Jean @Anna', mentions: ['Jean', 'Anna']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(postedBody(env).body.content, '<at id="0">Jean</at> <at id="1">Anna</at>');
});

test('escapes the first name inserted in the HTML', async () => {
    const env = mentionEnvironment([member('u-1', 'Tom Smith')], {'u-1': jsonResponse(200, {givenName: 'T<o>m & co'})});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Tom', mentions: ['Tom']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(postedBody(env).body.content, '<at id="0">T&lt;o&gt;m &amp; co</at>');
    assert.equal(postedBody(env).mentions[0].mentionText, 'T<o>m & co');
});

test('stops on unexpected profile errors', async () => {
    const env = mentionEnvironment([member('u-1', 'Tom Smith')], {'u-1': jsonResponse(500, {error: {code: 'InternalServerError'}})});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '@Tom', mentions: ['Tom']});
    assert.equal(outcome.ok, false);
    assert.match(outcome.error, /HTTP 500 InternalServerError/);
    assert.equal(posts(env).length, 0);
});

test('mentions the signed-in user in the self chat', async () => {
    const selfChat = `${GRAPH}/chats/${encodeURIComponent('48:notes')}`;
    const env = environment({
        routes: {
            [`GET ${GRAPH}/me`]: jsonResponse(200, {id: 'me', displayName: 'Eric Blanquer'}),
            [`GET ${GRAPH}/users/me`]: jsonResponse(200, {givenName: 'Eric'}),
            [`POST ${selfChat}/messages`]: echoMessage,
        },
    });
    const outcome = await approvedSend(env, {conversationId: '48:notes', html: '@Eric', mentions: ['Eric']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.title, 'Eric Blanquer');
    assert.equal(postedBody(env).body.content, '<at id="0">Eric</at>');
    assert.equal('tenantId' in postedBody(env).mentions[0].mentioned.user, false);
});

test('mentions channel members from the channel member list', async () => {
    const env = environment({
        routes: {
            [`GET ${CHANNEL_PATH}/members`]: jsonResponse(200, {value: [member('u-1', 'Marie Boudet')]}),
            [`GET ${GRAPH}/users/u-1`]: jsonResponse(200, {givenName: 'Marie'}),
            [`POST ${CHANNEL_PATH}/messages`]: echoMessage,
        },
    });
    const outcome = await approvedSend(env, {conversationId: CHANNEL_ID, html: '@Marie', mentions: ['Marie']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(postedBody(env).body.content, '<at id="0">Marie</at>');
});

test('previews the resolved message and its destination without posting it', async () => {
    const env = environment({
        routes: {
            [CHAT_MEMBERS]: jsonResponse(200, {value: [member('u-marie', 'Marie Boudet')]}),
            [`GET ${GRAPH}/users/u-marie`]: jsonResponse(200, {givenName: 'Marie'}),
        },
    });
    const outcome = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: 'Hi @Marie Boudet', mentions: ['Marie Boudet']});
    assert.equal(outcome.ok, true, outcome.error);
    const {approval, ...preview} = plain(outcome.result);
    assert.match(approval, /^[0-9a-f]{12}$/);
    assert.deepEqual(preview, {
        kind: 'chat', conversationId: CHAT_ID, threadType: 'Chat', title: 'Projet', html: 'Hi <at id="0">Marie</at>',
        mentions: [{mention: 'Marie Boudet', firstName: 'Marie', displayName: 'Marie Boudet'}],
    });
    assert.equal(posts(env).length, 0);
});

test('refuses to send without an approval code', async () => {
    const env = environment();
    const outcome = await env.teamsGraph({action: 'send', conversationId: CHAT_ID, html: 'hi'});
    assert.deepEqual({...outcome}, {ok: false, error: 'No approval code: preview the message and get the user approval first'});
    assert.equal(env.requests.length, 0);
});

test('refuses an approval code from another message, conversation, reply target or mention', async () => {
    const other = '19:other@thread.v2';
    const env = environment({
        conversations: [...DEFAULT_CONVERSATIONS, conversation(other, {topic: 'Other'})],
        routes: {
            [`GET ${CHANNEL_PATH}/members`]: jsonResponse(200, {value: [member('u-1', 'Marie Boudet'), member('u-2', 'Marie Curie')]}),
            [`GET ${GRAPH}/chats/${encodeURIComponent(other)}/members`]: jsonResponse(200, {value: [member('u-1', 'Marie Boudet')]}),
            [`GET ${GRAPH}/users/u-1`]: jsonResponse(200, {givenName: 'Marie'}),
            [`GET ${GRAPH}/users/u-2`]: jsonResponse(200, {givenName: 'Marie'}),
        },
    });
    const approved = {conversationId: CHANNEL_ID, replyTo: '1', html: 'Hi @Boudet', mentions: ['Boudet']};
    const {approval} = (await env.teamsGraph({...approved, action: 'preview'})).result;
    const changes = [
        {html: 'Hi @Boudet!'},
        {conversationId: other, replyTo: undefined},
        {replyTo: '2'},
        {replyTo: undefined},
        {html: 'Hi @Curie', mentions: ['Curie']},
    ];
    for (const change of changes) {
        const outcome = await env.teamsGraph({...approved, ...change, action: 'send', approval, htmlRules: HTML_RULES});
        assert.deepEqual({...outcome}, {ok: false, error: 'The message, conversation or mentions differ from the approved preview'});
    }
    assert.equal(posts(env).length, 0);
});

test('resolves each distinct mention name once', async () => {
    const env = mentionEnvironment(
        [member('u-marie', 'Marie Boudet'), member('u-marc', 'Marc Boudet')],
        {'u-marie': jsonResponse(200, {givenName: 'Marie'}), 'u-marc': jsonResponse(200, {givenName: 'Marc'})},
    );
    const outcome = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: '@Marc @Marie Boudet', mentions: ['Marc', 'Marie Boudet', 'Marc']});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(env.requests.filter(request => request.url.endsWith('/users/u-marc?$select=givenName')).length, 1);
    assert.deepEqual(Array.from(outcome.result.mentions, mention => mention.mention), ['Marc', 'Marie Boudet']);
});

test('asks the user in Teams before posting and restores the focus', async () => {
    const env = environment({routes: {[CHAT_MESSAGES]: jsonResponse(201, {id: '42'})}});
    const compose = env.document.createElement('textarea');
    env.document.body.append(compose);
    compose.focus();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>Bonjour</p>'}, current => {
        const dialog = current.dialog().children[0];
        assert.equal(dialog.getAttribute('role'), 'dialog');
        assert.equal(dialog.getAttribute('aria-modal'), 'true');
        assert.equal(current.document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Envoyer ce message\u00A0?');
        assert.equal(current.document.getElementById(dialog.getAttribute('aria-describedby')).textContent, 'Destination\u00A0: Projet');
        assert.deepEqual(current.texts(), [
            'Destination\u00A0: Projet', 'Le message est modifiable avant l\u2019envoi. Sans réponse, l\u2019envoi est annulé dans 5\u00A0min.',
        ]);
        const frame = current.frame();
        assert.equal(frame.getAttribute('sandbox'), 'allow-same-origin');
        assert.equal(frame.title, 'Message à envoyer, modifiable');
        assert.equal(frame.getAttribute('tabindex'), '-1');
        assert.equal(frame.src, 'blob:preview-1');
        assert.equal(current.blobs[0].type, 'text/html');
        assert.match(current.blobs[0].content, /^<!doctype html>.*<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>.*<\/style><\/head><body contenteditable="true"><p>Bonjour<\/p><\/body><\/html>$/);
        assert.equal(current.document.activeElement, current.button('Annuler'));
        assert.equal(current.timers[0].delay, 300_000);
        assert.equal(posts(current).length, 0);
        confirmInTeams(current);
    });
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(posts(env).length, 1);
    assert.equal(env.dialog(), null);
    assert.equal(env.document.activeElement, compose);
    assert.deepEqual(env.revoked, ['blob:preview-1']);
});

function previewRules(env) {
    const rules = {};
    const css = env.blobs[0].content.match(/<style>(.*)<\/style>/)[1];
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        for (const selector of selectors.split(',')) {
            const declarations = rules[selector.trim()] ??= {};
            for (const declaration of body.split(';').filter(Boolean)) {
                const separator = declaration.indexOf(':');
                declarations[declaration.slice(0, separator).trim()] = declaration.slice(separator + 1).trim();
            }
        }
    }
    return rules;
}

test('spaces the preview blocks as Teams renders them', async () => {
    const teamsSpacing = {
        p: '0', div: '0', ul: '0', ol: '0', li: '0', table: '0',
        blockquote: '7px', h1: '3px', h2: '3px', h3: '3px', h4: '1px', pre: '10px', hr: '10px',
    };
    const env = environment({routes: {[CHAT_MESSAGES]: jsonResponse(201, {id: '42'})}});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>a</p><p>b</p>'}, current => {
        const rules = previewRules(current);
        for (const [tag, margin] of Object.entries(teamsSpacing)) {
            assert.deepEqual([rules[tag]?.['margin-top'], rules[tag]?.['margin-bottom']], [margin, margin], tag);
        }
        assert.equal(rules['ul']['padding-left'], '26px');
        assert.equal(rules['ol']['padding-left'], '26px');
        confirmInTeams(current);
    });
    assert.equal(outcome.ok, true, outcome.error);
});

test('ignores scripted clicks and cancels on Escape', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'}, current => {
        current.button('Envoyer').dispatch('click', {isTrusted: false});
        assert.notEqual(current.dialog(), null);
        current.dialog().dispatch('keydown', {key: 'Escape'});
    });
    assert.deepEqual({...outcome}, {ok: false, error: 'The user cancelled the message in the Teams confirmation dialog'});
    assert.equal(posts(env).length, 0);
    assert.equal(env.dialog(), null);
});

test('cancels with the Annuler button and keeps the focus inside the dialog', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'}, current => {
        current.dialog().dispatch('keydown', {key: 'Tab'});
        assert.equal(current.document.activeElement, current.button('Envoyer'));
        current.dialog().dispatch('keydown', {key: 'Tab', shiftKey: true});
        assert.equal(current.document.activeElement, current.button('Annuler'));
        current.button('Annuler').dispatch('click', {isTrusted: false});
    });
    assert.equal(outcome.error, 'The user cancelled the message in the Teams confirmation dialog');
    assert.equal(posts(env).length, 0);
});

test('expires when the user does not answer', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi', confirmationTimeoutSeconds: 90}, current => {
        assert.equal(current.timers[0].delay, 90_000);
        assert.equal(current.texts()[1], 'Le message est modifiable avant l\u2019envoi. Sans réponse, l\u2019envoi est annulé dans 2\u00A0min.');
        const send = current.button('Envoyer');
        current.expire();
        send.dispatch('click', {isTrusted: true});
    });
    assert.equal(outcome.error, 'The Teams confirmation dialog expired after 90 s without an answer');
    assert.equal(posts(env).length, 0);
    assert.equal(env.dialog(), null);
});

test('shows the reply target and mentions, and refuses a second pending message', async () => {
    const env = environment({
        routes: {
            [`GET ${CHANNEL_PATH}/members`]: jsonResponse(200, {value: [member('u-1', 'Marie Boudet')]}),
            [`GET ${GRAPH}/users/u-1`]: jsonResponse(200, {givenName: 'Marie'}),
        },
    });
    const outcome = await approvedSend(env, {conversationId: CHANNEL_ID, replyTo: '7', html: '@Marie', mentions: ['Marie']}, async current => {
        assert.deepEqual(current.texts().slice(0, 2), ['Destination\u00A0: General, réponse dans un fil', 'Mentions\u00A0: Marie (Marie Boudet)']);
        const second = await startSend(current, {conversationId: CHAT_ID, html: 'other'});
        assert.equal((await second.sending).error, 'Another Teams message is waiting for confirmation');
        current.button('Annuler').dispatch('click');
    });
    assert.equal(outcome.error, 'The user cancelled the message in the Teams confirmation dialog');
    assert.equal(posts(env).length, 0);
});

function openEditor(env, ...children) {
    const frame = env.frame();
    const editor = new FakeFrameDocument(frame);
    editor.body = editor.element('body', {contenteditable: 'true'}, ...children);
    frame.contentDocument = editor;
    frame.dispatch('load');
    return editor;
}

function mentionedMarie() {
    return mentionEnvironment([member('u-marie', 'Marie Boudet')], {'u-marie': jsonResponse(200, {givenName: 'Marie'})});
}

const MARIE_MENTION = {
    id: 0,
    mentionText: 'Marie',
    mentioned: {user: {
        '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: 'u-marie', displayName: 'Marie Boudet', userIdentityType: 'aadUser', tenantId: 'tenant-id',
    }},
};

test('posts the message edited in the dialog with the styles Teams renders only', async () => {
    const env = mentionedMarie();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>Bonjour @Marie</p>', mentions: ['Marie']}, current => {
        const editor = openEditor(current);
        const mention = editor.element('at', {id: '0'}, 'Marie');
        const paragraph = editor.element('p', {}, 'Bonjour ', mention);
        editor.body.append(paragraph);
        assert.equal(mention.getAttribute('contenteditable'), null);
        current.frame().dispatch('load');
        assert.equal(mention.getAttribute('contenteditable'), 'false');
        const merged = editor.element('span', {style: 'font-size: 14px; font-weight: normal;'}, ' et merci');
        const hidden = editor.element('b', {style: 'display:none'}, '!');
        const unsafe = editor.element('span', {style: 'color: red; background-color: url(https://x)'}, '?');
        paragraph.append(merged, hidden, unsafe);
        editor.dispatch('input');
        assert.equal(merged.getAttribute('style'), 'font-weight:normal');
        assert.equal(hidden.hasAttribute('style'), false);
        assert.equal(unsafe.getAttribute('style'), 'color:red');
        confirmInTeams(current);
    });
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.editedByUser, true);
    assert.deepEqual(postedBody(env), {
        body: {contentType: 'html', content: '<p>Bonjour <at id="0">Marie</at><span style="font-weight:normal"> et merci</span><b>!</b><span style="color:red">?</span></p>'},
        mentions: [MARIE_MENTION],
    });
});

test('drops the mentions removed from the message in the dialog', async () => {
    const env = mentionedMarie();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'Bonjour @Marie', mentions: ['Marie']}, current => {
        const editor = openEditor(current, 'Bonjour ', 'Marie, merci');
        editor.dispatch('input');
        confirmInTeams(current);
    });
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(postedBody(env), {body: {contentType: 'html', content: 'Bonjour Marie, merci'}});
});

test('keeps the dialog open until an unsupported, empty or lost edit is fixed or cancelled', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>hi</p>'}, current => {
        const editor = openEditor(current);
        editor.body.append(
            editor.element('p', {}, 'hi'),
            editor.element('font', {color: 'red'}, 'a'),
            editor.element('span', {class: 'x'}, 'b'),
            editor.element('a', {href: 'javascript:alert(1)'}, 'c'),
            editor.element('at', {id: '3'}, 'Paul'),
            editor.element('span', {class: 'y'}, 'd'),
        );
        editor.dispatch('input');
        confirmInTeams(current);
        assert.deepEqual(current.texts().slice(1, 2), [
            'Mise en forme non prise en charge par Teams : <font>, attribut class sur <span>, lien vers javascript:alert(1), mention inconnue',
        ]);
        assert.equal(current.document.getElementById('teams-assistant-send-confirmation-error').getAttribute('role'), 'alert');
        assert.equal(editor.activeElement, editor.body);
        assert.equal(current.document.activeElement, current.frame());
        editor.body.children = [];
        editor.dispatch('input');
        assert.equal(current.texts().length, 2);
        confirmInTeams(current);
        assert.equal(current.texts()[1], 'Le message est vide.');
        editor.body.append(editor.element('p', {}, 'ok'));
        editor.dispatch('input');
        editor.URL = 'about:blank';
        current.button('Annuler').focus();
        confirmInTeams(current);
        assert.equal(current.texts()[1], 'Le message modifié n’est plus disponible.');
        assert.equal(current.document.activeElement, current.frame());
        assert.equal(posts(current).length, 0);
        editor.dispatch('keydown', {key: 'Escape'});
    });
    assert.equal(outcome.error, 'The user cancelled the message in the Teams confirmation dialog');
    assert.equal(posts(env).length, 0);
});

test('pastes plain text only, ignores drops and cycles the focus through the message and buttons', async () => {
    const env = environment({routes: {[CHAT_MESSAGES]: jsonResponse(201, {id: '42'})}});
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: '<p>hi</p>'}, current => {
        const editor = openEditor(current, 'hi');
        const prevented = [];
        const clipboardData = {getData: type => (type === 'text/plain' ? 'collé' : '<b style="font-size:30px">collé</b>')};
        editor.dispatch('paste', {clipboardData, preventDefault: () => prevented.push('paste')});
        editor.dispatch('drop', {preventDefault: () => prevented.push('drop')});
        assert.deepEqual(prevented, ['paste', 'drop']);
        assert.deepEqual(editor.commands, [['insertText', false, 'collé']]);
        const overlay = current.dialog();
        overlay.dispatch('keydown', {key: 'Tab'});
        assert.equal(current.document.activeElement, current.button('Envoyer'));
        overlay.dispatch('keydown', {key: 'Tab'});
        assert.equal(editor.activeElement, editor.body);
        assert.equal(current.document.activeElement, current.frame());
        editor.dispatch('keydown', {key: 'Tab'});
        assert.equal(current.document.activeElement, current.button('Annuler'));
        overlay.dispatch('keydown', {key: 'Tab', shiftKey: true});
        assert.equal(current.document.activeElement, current.frame());
        editor.dispatch('keydown', {key: 'Tab', shiftKey: true});
        assert.equal(current.document.activeElement, current.button('Envoyer'));
        editor.dispatch('keydown', {key: 'Escape', isComposing: true});
        assert.notEqual(current.dialog(), null);
        confirmInTeams(current);
    });
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.editedByUser, undefined);
    assert.deepEqual(postedBody(env), {body: {contentType: 'html', content: '<p>hi</p>'}});
});

test('ignores a frame that no longer shows the message', async () => {
    const env = environment();
    const outcome = await approvedSend(env, {conversationId: CHAT_ID, html: 'hi'}, current => {
        const frame = current.frame();
        const editor = new FakeFrameDocument(frame);
        editor.URL = 'about:blank';
        editor.body = editor.element('body', {}, editor.element('at', {id: '0'}, 'x'));
        frame.contentDocument = editor;
        frame.dispatch('load');
        assert.deepEqual(editor.listeners, {});
        assert.equal(editor.body.children[0].getAttribute('contenteditable'), null);
        current.button('Annuler').dispatch('click');
    });
    assert.equal(outcome.error, 'The user cancelled the message in the Teams confirmation dialog');
});

test('refuses to send without the HTML rules of the dialog editor', async () => {
    const env = environment();
    const preview = await env.teamsGraph({action: 'preview', conversationId: CHAT_ID, html: 'hi'});
    const requestCount = env.requests.length;
    const outcome = await env.teamsGraph({action: 'send', conversationId: CHAT_ID, html: 'hi', approval: preview.result.approval});
    assert.deepEqual({...outcome}, {ok: false, error: 'The message HTML rules are required to edit the message in the confirmation dialog'});
    assert.equal(env.requests.length, requestCount);
    assert.equal(env.dialog(), null);
});

function membersUrl(chatId) {
    return `/chats/${encodeURIComponent(chatId)}/members`;
}

function lastMessage(composetime, imdisplayname = 'Someone') {
    return {lastMessage: {composetime, imdisplayname}};
}

function listEnvironment(conversations, graph = {}) {
    return environment({
        conversations: [],
        graph,
        routes: {[`GET ${CHAT_SERVICE}/v1/users/ME/conversations`]: jsonResponse(200, {conversations})},
    });
}

test('names conversations from their topic, members, channel or last author', async () => {
    const env = listEnvironment([
        conversation('19:one@unq.gbl.spaces', {productThreadType: 'OneToOneChat'}, lastMessage('2026-10-21T07:00:00.0000000Z')),
        conversation('19:group@thread.v2', {productThreadType: 'Chat'}, lastMessage('2026-10-21T06:00:00Z')),
        conversation('19:bot@unq.gbl.spaces', {}, lastMessage('2026-10-21T05:00:00Z', 'Jira Cloud​')),
        conversation('19:mine@unq.gbl.spaces', {}, lastMessage('2026-10-21T04:30:00Z', 'Eric Blanquer')),
        conversation('19:topic@thread.v2', {topic: '  Release  '}, lastMessage('2026-10-21T04:00:00Z')),
        conversation('48:notes', {}, lastMessage('2026-10-21T03:00:00Z')),
        conversation(CHANNEL_ID, {topic: 'Annonces', groupId: 'team-x'}, lastMessage('2026-10-21T02:00:00Z')),
        conversation('19:general@thread.skype', {groupId: 'team-y'}, lastMessage('2026-10-21T01:00:00Z')),
        conversation('19:lost@thread.v2', {}, lastMessage('2026-10-21T00:00:00Z')),
    ], {
        [membersUrl('19:one@unq.gbl.spaces')]: found({value: [member('me', 'Eric Blanquer'), member('u-1', 'Marie Boudet​')]}),
        [membersUrl('19:group@thread.v2')]: found({value: ['A', 'B', 'C', 'D', 'E', 'F'].map(name => member(`u-${name}`, name)).concat(member('me', 'Eric'))}),
        [membersUrl('19:bot@unq.gbl.spaces')]: found({value: [member('me', 'Eric Blanquer')]}),
        [membersUrl('19:mine@unq.gbl.spaces')]: found({value: [member('me', 'Eric Blanquer')]}),
        '/teams/team-x?$select=displayName': found({displayName: 'Infinity'}),
        '/teams/team-y?$select=displayName': found({displayName: 'Social'}),
        [`/teams/team-y/channels/${encodeURIComponent('19:general@thread.skype')}?$select=displayName`]: found({displayName: 'General'}),
    });
    const outcome = await env.teamsGraph({action: 'chats', limit: 20});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(outcome.result.map(item => item.title), [
        'Marie Boudet', 'A, B, C, D +2', 'Jira Cloud', 'Eric Blanquer', 'Release', 'Eric Blanquer', 'Infinity > Annonces', 'Social > General', null,
    ]);
    assert.deepEqual(plain(outcome.result[0]), {
        kind: 'chat', conversationId: '19:one@unq.gbl.spaces', threadType: 'OneToOneChat', title: 'Marie Boudet',
        lastActivity: '2026-10-21T07:00:00.000Z', lastAuthor: 'Someone',
    });
    assert.equal(outcome.result[6].teamId, 'team-x');
});

test('lists visible conversations by last activity and resolves only the listed titles', async () => {
    const env = listEnvironment([
        conversation('19:old@thread.v2', {}, {properties: {lastimreceivedtime: '2026-10-01T00:00:00Z'}}),
        conversation('48:mentions', {}, lastMessage('2026-10-21T09:00:00Z')),
        conversation('19:hidden@thread.v2', {hidden: 'true', topic: 'Hidden'}, lastMessage('2026-10-21T09:00:00Z')),
        conversation('19:new@thread.v2', {topic: 'New'}, lastMessage('2026-10-21T08:00:00Z')),
        conversation('19:created@thread.v2', {createdat: '2026-10-10T00:00:00Z'}),
        conversation('19:unknown@thread.v2', {}),
    ]);
    const outcome = await env.teamsGraph({action: 'chats', limit: 2});
    assert.deepEqual(outcome.result.map(item => item.conversationId), ['19:new@thread.v2', '19:created@thread.v2']);
    assert.deepEqual(batchedUrls(env), [[ME_URL, membersUrl('19:created@thread.v2')]]);
    assert.match(env.requests.find(request => request.url.startsWith(CHAT_SERVICE)).url, /\?view=msnp24Equivalent&pageSize=500&startTime=1$/);
});

test('searches every conversation title without case or accents', async () => {
    const conversations = Array.from({length: 25}, (unused, index) => conversation(`19:c${index}@thread.v2`, {},
        lastMessage(`2026-10-${String(25 - index).padStart(2, '0')}T00:00:00Z`)));
    const graph = Object.fromEntries(conversations.map((item, index) => [membersUrl(item.id),
        found({value: [member(`u-${index}`, index === 23 ? 'Hélène Dupont' : `Person ${index}`)]})]));
    const env = listEnvironment(conversations, graph);
    const outcome = await env.teamsGraph({action: 'chats', query: 'DUPONT helene', limit: 1});
    assert.deepEqual(outcome.result.map(item => item.title), ['Hélène Dupont']);
    assert.deepEqual(batchedUrls(env).map(urls => urls.length), [20, 6]);
});

function messagesUrl(threadId) {
    return `${conversationUrl(threadId)}/messages`;
}

function message(id, extra = {}) {
    return {id, messagetype: 'RichText/Html', content: `<p>${id}</p>`, imdisplayname: 'Alice', composetime: '2026-10-21T07:12:44.0960000Z', ...extra};
}

test('reads the latest user messages oldest first across pages', async () => {
    const older = `${messagesUrl(CHAT_ID)}?startTime=1&syncState=abc&pageSize=3`;
    const env = environment({
        routes: {
            [`GET ${messagesUrl(CHAT_ID)}`]: (url) => (url.includes('syncState') ? jsonResponse(200, {
                messages: [message('3'), message('2'), message('1')], _metadata: {backwardLink: null},
            }) : jsonResponse(200, {
                messages: [message('6'), {id: '5', messagetype: 'ThreadActivity/AddMember', content: '<addmember/>'}, message('4')],
                _metadata: {backwardLink: older},
            })),
        },
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID, limit: 3});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(plain(outcome.result.messages).map(item => item.id), ['3', '4', '6']);
    assert.equal(outcome.result.title, 'Projet');
    const pages = env.requests.filter(request => request.url.includes('/messages'));
    assert.match(pages[0].url, /\/messages\?view=msnp24Equivalent%7CsupportsMessageProperties&pageSize=3&startTime=1$/);
    assert.equal(pages[1].url, older);
});

test('returns the latest created messages when older ones were updated recently', async () => {
    const older = `${messagesUrl(CHAT_ID)}?startTime=1&syncState=older`;
    const routes = {
        [`GET ${messagesUrl(CHAT_ID)}`]: url => jsonResponse(200, url.includes('syncState') ? {
            messages: [message('60', {version: '60'}), message('40', {version: '40'})],
        } : {
            messages: [message('50', {version: '90'}), message('80', {version: '80'}), message('70', {version: '70'})],
            _metadata: {backwardLink: older},
        }),
    };
    const two = environment({routes});
    assert.deepEqual(plain((await two.teamsGraph({action: 'read', conversationId: CHAT_ID, limit: 2})).result.messages).map(item => item.id), ['70', '80']);
    assert.equal(two.requests.filter(request => request.url.includes('/messages')).length, 1);
    const three = environment({routes});
    assert.deepEqual(plain((await three.teamsGraph({action: 'read', conversationId: CHAT_ID, limit: 3})).result.messages).map(item => item.id), ['60', '70', '80']);
    assert.equal(three.requests.filter(request => request.url.includes('/messages')).length, 2);
});

test('summarizes message details', async () => {
    const env = environment({
        routes: {
            [`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {
                messages: [
                    message('5', {messagetype: 'Text', content: 'a < b', imdisplayname: '', fromDisplayNameInToken: 'Bob​'}),
                    message('4', {from: `${CHAT_SERVICE}/v1/users/ME/contacts/8:orgid:${AUTHOR_ID.toUpperCase()}`, properties: {files: JSON.stringify([
                        {fileName: 'report.pdf', sharepointIds: {driveId: 'b!drive-1'}, fileInfo: {itemId: 'ITEM1'}},
                        {title: 'notes.txt', sharepointIds: {driveId: 'b!drive-1'}},
                        {},
                    ])}}),
                    message('3', {properties: {deletetime: 1, edittime: 1}, content: ''}),
                    message('2', {properties: {edittime: 1792529524490, subject: 'Release', files: 'not json'}}),
                    message('1', {imdisplayname: null, composetime: 'bad', originalarrivaltime: '2026-10-21T07:00:00Z', properties: {files: '[]'}}),
                ],
            }),
        },
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.deepEqual(plain(outcome.result.messages), [
        {id: '1', time: '2026-10-21T07:00:00.000Z', author: null, html: '<p>1</p>'},
        {id: '2', time: '2026-10-21T07:12:44.096Z', author: 'Alice', subject: 'Release', edited: true, html: '<p>2</p>'},
        {id: '3', time: '2026-10-21T07:12:44.096Z', author: 'Alice', deleted: true},
        {id: '4', time: '2026-10-21T07:12:44.096Z', author: 'Alice', html: '<p>4</p>', files: [
            {name: 'report.pdf', driveId: 'b!drive-1', itemId: 'ITEM1', authorId: AUTHOR_ID},
            {name: 'notes.txt'},
        ]},
        {id: '5', time: '2026-10-21T07:12:44.096Z', author: 'Bob', text: 'a < b'},
    ]);
});

test('flags the messages of the signed-in user only when the cached account is unambiguous', async () => {
    const from = id => `${CHAT_SERVICE}/v1/users/ME/contacts/8:orgid:${id}`;
    const routes = {
        [`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {
            messages: [message('3', {from: from('8a7c6d2e-1f0b-4c3d-9e8f-7a6b5c4d3e2f')}), message('2', {from: from(AUTHOR_ID.toUpperCase())}), message('1')],
        }),
    };
    const account = `${AUTHOR_ID}.tenant-id`;
    const credentials = [accessToken('graph-token', NOW_SECONDS + 3600, SEND_SCOPES, account), accessToken('chat-token', NOW_SECONDS + 3600, CHAT_SCOPES, account)];
    const mine = await environment({credentials, routes}).teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(mine.ok, true, mine.error);
    assert.deepEqual(plain(mine.result.messages).map(item => [item.id, item.fromMe]), [['1', undefined], ['2', true], ['3', undefined]]);
    const otherAccount = accessToken('other-token', NOW_SECONDS + 3600, 'openid https://other.example/.default', 'other.tenant-id');
    const ambiguous = await environment({credentials: [...credentials, otherAccount], routes})
        .teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(ambiguous.ok, true, ambiguous.error);
    assert.equal(plain(ambiguous.result.messages).some(item => item.fromMe), false);
});

test('reads the replies of a channel post', async () => {
    const thread = `${CHANNEL_ID};messageid=100`;
    const env = environment({
        routes: {[`GET ${messagesUrl(thread)}`]: jsonResponse(200, {messages: [message('101', {rootMessageId: '100'}), message('100', {rootMessageId: '100'})]})},
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHANNEL_ID, threadId: '100'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.threadId, '100');
    assert.deepEqual(plain(outcome.result.messages).map(item => [item.id, item.replyTo]), [['100', undefined], ['101', '100']]);
});

test('refuses reply threads outside channels and foreign paging links', async () => {
    const thread = await environment().teamsGraph({action: 'read', conversationId: CHAT_ID, threadId: '100'});
    assert.equal(thread.error, 'Only channel posts have reply threads');
    const env = environment({
        routes: {[`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {messages: [message('1')], _metadata: {backwardLink: 'https://evil.example/steal?x=1'}})},
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID, limit: 5});
    assert.equal(outcome.error, 'Unexpected Teams chat service link: https://evil.example/steal');
    assert.equal(env.requests.some(request => request.url.startsWith('https://evil.example')), false);
});

test('stops paging when the service repeats the same link', async () => {
    const same = `${messagesUrl(CHAT_ID)}?startTime=1&syncState=loop`;
    const env = environment({routes: {[`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {messages: [message('1')], _metadata: {backwardLink: same}})}});
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID, limit: 50});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(env.requests.filter(request => request.url.includes('/messages')).length, 2);
});

function messageRequests(env) {
    return env.requests.filter(request => request.url.includes('/messages')).map(request => request.url);
}

test('reads a chat from a given message on, oldest first, across every page', async () => {
    const older = `${messagesUrl(CHAT_ID)}?startTime=20&syncState=older`;
    const env = environment({
        routes: {
            [`GET ${messagesUrl(CHAT_ID)}/20`]: jsonResponse(200, message('20')),
            [`GET ${messagesUrl(CHAT_ID)}`]: url => jsonResponse(200, url.includes('syncState') ? {
                messages: [message('20'), message('10', {version: '45'})], _metadata: {backwardLink: null},
            } : {
                messages: [message('50'), message('40', {version: '60'}), {id: '35', messagetype: 'ThreadActivity/AddMember'}, message('30')],
                _metadata: {backwardLink: older},
            }),
        },
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID, messageId: '20', limit: 3});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.threadId, undefined);
    assert.deepEqual(plain(outcome.result.messages).map(item => [item.id, item.target]), [['20', true], ['30', undefined], ['40', undefined]]);
    const urls = messageRequests(env);
    assert.equal(urls[0], `${messagesUrl(CHAT_ID)}/20`);
    assert.match(urls[1], /\/messages\?view=msnp24Equivalent%7CsupportsMessageProperties&pageSize=200&startTime=20$/);
    assert.deepEqual(urls.slice(2), [older]);
});

test('reads a channel reply within its thread, after the post it answers', async () => {
    const thread = `${CHANNEL_ID};messageid=100`;
    const env = environment({
        routes: {
            [`GET ${messagesUrl(CHANNEL_ID)}/102`]: jsonResponse(200, message('102', {rootMessageId: '100'})),
            [`GET ${messagesUrl(CHANNEL_ID)}/100`]: jsonResponse(200, message('100')),
            [`GET ${messagesUrl(thread)}`]: jsonResponse(200, {
                messages: [message('104', {rootMessageId: '100'}), message('103', {rootMessageId: '100'}), message('102', {rootMessageId: '100'})],
            }),
        },
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHANNEL_ID, messageId: '102'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.threadId, '100');
    assert.deepEqual(plain(outcome.result.messages).map(item => [item.id, item.replyTo, item.target]), [
        ['100', undefined, undefined], ['102', '100', true], ['103', '100', undefined], ['104', '100', undefined],
    ]);
    const page = messageRequests(env)[1];
    assert.equal(page.startsWith(`${messagesUrl(thread)}?`) && page.endsWith('&startTime=102'), true, page);
});

test('reads a whole channel post thread from the post', async () => {
    const thread = `${CHANNEL_ID};messageid=100`;
    const env = environment({
        routes: {
            [`GET ${messagesUrl(CHANNEL_ID)}/100`]: jsonResponse(200, message('100')),
            [`GET ${messagesUrl(thread)}`]: jsonResponse(200, {messages: [message('101', {rootMessageId: '100'}), message('100', {rootMessageId: '100'})]}),
        },
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHANNEL_ID, messageId: '100'});
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.threadId, '100');
    assert.deepEqual(plain(outcome.result.messages).map(item => [item.id, item.target]), [['100', true], ['101', undefined]]);
    assert.equal(messageRequests(env).length, 2);
});

test('reports a message missing from the conversation before reading it', async () => {
    const env = environment({
        routes: {[`GET ${messagesUrl(CHAT_ID)}/99`]: jsonResponse(404, {subCode: 'MessageNotFound'})},
    });
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID, messageId: '99'});
    assert.equal(outcome.error, `Message 99 does not exist in conversation ${CHAT_ID}`);
    assert.equal(messageRequests(env).length, 1);
});

test('downloads Teams images with the chat service token only', async () => {
    const image = 'https://eu-api.asm.skype.com/v1/objects/0-frca-d9-6ced/views/imgo';
    const missing = 'https://eu-api.asm.skype.com/v1/objects/0-frca-d9-gone/views/imgo';
    const page = 'https://us-api.asm.skype.com/v1/objects/0-wus-d1-page/views/imgo';
    const broken = 'https://eu-api.asm.skype.com/v1/objects/0-frca-d9-broken/views/imgo';
    const large = Array.from({length: 70000}, (unused, index) => index % 256);
    const env = environment({
        routes: {
            [`GET ${image}`]: imageResponse(200, 'Image/PNG; charset=binary', [137, 80, 78, 71]),
            [`GET ${missing}`]: imageResponse(404, 'application/json'),
            [`GET ${page}`]: imageResponse(200, 'text/html', [60]),
            [`GET ${broken}`]: () => {
                throw new Error('network down');
            },
            [`GET ${image.replace('6ced', 'large')}`]: imageResponse(200, 'image/jpeg', large),
        },
    });
    const outcome = await env.teamsGraph({action: 'images', urls: [
        image, missing, page, broken, image.replace('6ced', 'large'), 'https://eu-api.asm.skype.com.evil.example/v1/objects/x/views/imgo',
        `https://evil.example/steal?next=${image}`, `${image}?token=1`, '',
    ]});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(plain(outcome.result), [
        {contentType: 'image/png', data: Buffer.from([137, 80, 78, 71]).toString('base64')},
        {error: 'Teams image download failed with HTTP 404'},
        {error: 'Teams image has an unexpected content type: text/html'},
        {error: 'Teams image download failed: network down'},
        {contentType: 'image/jpeg', data: Buffer.from(large).toString('base64')},
        {error: 'Not a Teams image: https://eu-api.asm.skype.com.evil.example/v1/objects/x/views/imgo'},
        {error: 'Not a Teams image: https://evil.example/steal'},
        {error: `Not a Teams image: ${image}`},
        {error: 'Not a Teams image: '},
    ]);
    assert.deepEqual(env.requests.map(request => [request.url, request.headers.Authorization]), [image, missing, page, broken, image.replace('6ced', 'large')]
        .map(url => [url, 'Bearer chat-token']));
});

test('downloads no image without asking for a token', async () => {
    const env = environment({credentials: []});
    assert.deepEqual(plain(await env.teamsGraph({action: 'images', urls: []})), {ok: true, result: []});
    assert.deepEqual(env.requests, []);
});

function fileItemUrl(driveId, itemId) {
    return `${GRAPH}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`;
}

function attachment(driveId, itemId, authorId = AUTHOR_ID) {
    return {driveId, itemId, authorId};
}

test('downloads an attachment identified only by its SharePoint sharing link', async () => {
    const shareUrl = 'https://tenant-my.sharepoint.com/:t:/g/personal/alice/équipe?email=eric%40example.com';
    const sharedItem = `${GRAPH}/shares/u!${Buffer.from(shareUrl).toString('base64url')}/driveItem`;
    const drive = 'b!drive-1';
    const item = fileItemUrl(drive, 'ITEM1');
    const env = environment({
        credentials: [...VALID_TOKENS, accessToken('files-token', NOW_SECONDS + 3600, 'https://graph.microsoft.com/Files.ReadWrite.All')],
        routes: {
            [`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {messages: [message('1', {
                from: `${CHAT_SERVICE}/v1/users/ME/contacts/8:orgid:${AUTHOR_ID}`,
                properties: {files: JSON.stringify([{
                    fileName: 'support.md', sharepointIds: null, fileInfo: {itemId: 'ITEM1', shareUrl},
                }])},
            })]}),
            [`GET ${sharedItem}`]: jsonResponse(200, {id: 'ITEM1', parentReference: {driveId: drive}}),
            [`GET ${item}`]: jsonResponse(200, {size: 2, createdBy: {user: {id: AUTHOR_ID}}}),
            [`GET ${item}/content`]: fileResponse(200, [[104, 105]]),
        },
    });
    const read = await env.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(read.ok, true, read.error);
    const start = env.requests.length;
    const outcome = await env.teamsGraph({action: 'files', files: read.result.messages[0].files});
    assert.deepEqual(plain(outcome), {ok: true, result: [{data: Buffer.from('hi').toString('base64')}]});
    assert.deepEqual(env.requests.slice(start).map(request => [request.url, request.headers.Authorization]), [
        `${sharedItem}?$select=id,parentReference`, `${item}?$select=size,createdBy`, `${item}/content`,
    ].map(url => [url, 'Bearer files-token']));
});

test('validates sharing links and resolved identifiers before downloading', async () => {
    const shareUrl = 'https://tenant.sharepoint.com/:t:/s/team/shared';
    const sharedItem = `${GRAPH}/shares/u!${Buffer.from(shareUrl).toString('base64url')}/driveItem`;
    const credentials = [...VALID_TOKENS, accessToken('files-token', NOW_SECONDS + 3600, 'https://graph.microsoft.com/Files.ReadWrite.All')];
    const invalid = environment({credentials});
    const outcome = await invalid.teamsGraph({action: 'files', files: [
        {shareUrl, authorId: ''}, {shareUrl: 'http://tenant.sharepoint.com/file', authorId: AUTHOR_ID},
        {shareUrl: 'https://tenant.sharepoint.com.evil.example/file', authorId: AUTHOR_ID},
        {shareUrl: 'https://tenant.sharepoint.com@evil.example/file', authorId: AUTHOR_ID},
    ]});
    assert.deepEqual(plain(outcome), {ok: true, result: Array(4).fill({error: 'Not a OneDrive or SharePoint file'})});
    assert.deepEqual(invalid.requests, []);
    for (const resolved of [{}, {id: 'ITEM1'}, {id: '../../me', parentReference: {driveId: 'b!drive'}},
        {id: 'ITEM1', parentReference: {driveId: '../../me'}}]) {
        const env = environment({credentials, routes: {[`GET ${sharedItem}`]: jsonResponse(200, resolved)}});
        const answer = await env.teamsGraph({action: 'files', files: [{shareUrl, authorId: AUTHOR_ID}]});
        assert.deepEqual(plain(answer), {ok: true, result: [{error: 'Not a OneDrive or SharePoint file'}]});
        assert.equal(env.requests.length, 1);
    }
    const missing = environment({credentials, routes: {[`GET ${sharedItem}`]: jsonResponse(404, {error: {code: 'itemNotFound'}})}});
    const answer = await missing.teamsGraph({action: 'files', files: [{shareUrl, authorId: AUTHOR_ID}]});
    assert.equal(answer.ok, true);
    assert.match(answer.result[0].error, /Teams file download failed: Graph GET .* HTTP 404 itemNotFound/);
    assert.equal(missing.requests.length, 1);
});

test('downloads the attached files of their author with the Graph files token, one after the other', async () => {
    const drive = 'b!EZ7z-ihQ_RhU';
    const cancelled = [];
    const author = {createdBy: {user: {id: AUTHOR_ID.toUpperCase()}}};
    const order = [];
    const metadata = (itemId, body) => {
        return () => {
            order.push(itemId);
            return jsonResponse(200, body);
        };
    };
    const env = environment({
        credentials: [...VALID_TOKENS, accessToken('files-token', NOW_SECONDS + 3600, 'https://graph.microsoft.com/Files.ReadWrite.All')],
        routes: {
            [`GET ${fileItemUrl(drive, 'OK1')}`]: metadata('OK1', {size: 2, ...author}),
            [`GET ${fileItemUrl(drive, 'OK1')}/content`]: fileResponse(200, [[104], [105]]),
            [`GET ${fileItemUrl(drive, 'FOREIGN')}`]: metadata('FOREIGN', {size: 2, createdBy: {user: {id: 'someone-else'}}}),
            [`GET ${fileItemUrl(drive, 'ANONYMOUS')}`]: metadata('ANONYMOUS', {size: 2, createdBy: {application: {id: 'app'}}}),
            [`GET ${fileItemUrl(drive, 'GONE')}`]: jsonResponse(404, {error: {code: 'itemNotFound'}}),
            [`GET ${fileItemUrl(drive, 'MISSING')}`]: metadata('MISSING', {size: 2, ...author}),
            [`GET ${fileItemUrl(drive, 'MISSING')}/content`]: fileResponse(404),
            [`GET ${fileItemUrl(drive, 'DECLARED')}`]: metadata('DECLARED', {size: MAX_FILE_BYTES + 1, ...author}),
            [`GET ${fileItemUrl(drive, 'STREAM')}`]: metadata('STREAM', {size: 1, ...author}),
            [`GET ${fileItemUrl(drive, 'STREAM')}/content`]: fileResponse(200, [new Uint8Array(MAX_FILE_BYTES), [1], [2]], cancelled),
            [`GET ${fileItemUrl(drive, 'BROKEN')}`]: metadata('BROKEN', {...author}),
            [`GET ${fileItemUrl(drive, 'BROKEN')}/content`]: () => {
                throw new Error('network down');
            },
        },
    });
    const outcome = await env.teamsGraph({action: 'files', files: [
        attachment(drive, 'OK1'), attachment(drive, 'FOREIGN'), attachment(drive, 'ANONYMOUS'), attachment(drive, 'GONE'),
        attachment(drive, 'MISSING'), attachment(drive, 'DECLARED'), attachment(drive, 'STREAM'), attachment(drive, 'BROKEN'),
        attachment('drive-without-prefix', 'OK1'), attachment(drive, '../../me'), attachment(drive, 'OK1', ''), {driveId: drive}, null,
    ]});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(plain(outcome.result), [
        {data: Buffer.from('hi').toString('base64')},
        {error: 'Teams file was not created by the author of the message'},
        {error: 'Teams file was not created by the author of the message'},
        {error: `Teams file download failed: Graph GET ${fileItemUrl(drive, 'GONE')} failed with HTTP 404 itemNotFound`},
        {error: 'Teams file download failed with HTTP 404'},
        {error: `Teams file is larger than ${MAX_FILE_BYTES} bytes`},
        {error: `Teams file is larger than ${MAX_FILE_BYTES} bytes`},
        {error: 'Teams file download failed: network down'},
        {error: 'Not a OneDrive or SharePoint file'},
        {error: 'Not a OneDrive or SharePoint file'},
        {error: 'Not a OneDrive or SharePoint file'},
        {error: 'Not a OneDrive or SharePoint file'},
        {error: 'Not a OneDrive or SharePoint file'},
    ]);
    assert.deepEqual(cancelled, [1]);
    assert.deepEqual(order, ['OK1', 'FOREIGN', 'ANONYMOUS', 'MISSING', 'DECLARED', 'STREAM', 'BROKEN']);
    assert.deepEqual(env.requests.map(request => [request.url, request.headers.Authorization]), [
        `${fileItemUrl(drive, 'OK1')}?$select=size,createdBy`, `${fileItemUrl(drive, 'OK1')}/content`,
        `${fileItemUrl(drive, 'FOREIGN')}?$select=size,createdBy`, `${fileItemUrl(drive, 'ANONYMOUS')}?$select=size,createdBy`,
        `${fileItemUrl(drive, 'GONE')}?$select=size,createdBy`,
        `${fileItemUrl(drive, 'MISSING')}?$select=size,createdBy`, `${fileItemUrl(drive, 'MISSING')}/content`,
        `${fileItemUrl(drive, 'DECLARED')}?$select=size,createdBy`,
        `${fileItemUrl(drive, 'STREAM')}?$select=size,createdBy`, `${fileItemUrl(drive, 'STREAM')}/content`,
        `${fileItemUrl(drive, 'BROKEN')}?$select=size,createdBy`, `${fileItemUrl(drive, 'BROKEN')}/content`,
    ].map(url => [url, 'Bearer files-token']));
});

test('refuses to download files without a token able to read them', async () => {
    const env = environment();
    const outcome = await env.teamsGraph({action: 'files', files: [attachment('b!drive', 'ITEM')]});
    assert.equal(outcome.error, 'No valid Graph files token is cached and 0 Teams refresh tokens were found');
    assert.deepEqual(env.requests, []);
});

test('downloads no file without asking for a token', async () => {
    const env = environment({credentials: []});
    assert.deepEqual(plain(await env.teamsGraph({action: 'files', files: []})), {ok: true, result: []});
    assert.deepEqual(plain(await env.teamsGraph({action: 'files'})), {ok: true, result: []});
    assert.deepEqual(env.requests, []);
});

test('keeps the user messages Teams receives, without their deletions, and forgets them 30 days after keeping them', async () => {
    const env = environment();
    env.indexedDB.seed([
        keptMessage(CHAT_ID, 'expired', {keptAt: NOW_MS - 30 * DAY_MS - 1}),
        keptMessage(CHAT_ID, 'month', {keptAt: NOW_MS - 30 * DAY_MS}),
        keptMessage(CHAT_ID, '7', {content: '<p>original</p>'}),
    ]);
    const outcome = await env.teamsGraph({action: 'keep', messages: [
        {conversationId: CHAT_ID, message: message('7', {content: '<p>edited</p>', from: 'contact', version: String(NOW_MS), properties: {edittime: String(NOW_MS), files: JSON.stringify([{fileName: 'rapport.pdf'}, {title: 'notes.docx'}, {}])}})},
        {conversationId: `${CHANNEL_ID};messageid=100`, message: message('8', {messagetype: 'Text', content: 'reply', imdisplayname: '', fromDisplayNameInToken: 'Bob'})},
        {conversationId: CHAT_ID, message: message('7', {content: '', properties: {deletetime: 2}})},
        {conversationId: CHAT_ID, message: message('9', {content: '', properties: {deletetime: 1}})},
        {conversationId: CHAT_ID, message: {id: '10', messagetype: 'Control/Typing', content: 'typing'}},
        {conversationId: CHAT_ID, message: message(undefined)},
        {conversationId: CHAT_ID},
    ]});
    assert.deepEqual(plain(outcome), {ok: true, result: {kept: 2}});
    await settle();
    assert.deepEqual(env.indexedDB.records(), [
        {conversationId: CHAT_ID, id: '7', keptAt: NOW_MS, messagetype: 'RichText/Html', content: '<p>edited</p>', imdisplayname: 'Alice', composetime: '2026-10-21T07:12:44.0960000Z', files: ['rapport.pdf', 'notes.docx'], versions: [
            {version: '0', time: null, messagetype: 'RichText/Html', content: '<p>original</p>'},
            {version: String(NOW_MS), time: new Date(NOW_MS).toISOString(), messagetype: 'RichText/Html', content: '<p>edited</p>'},
        ]},
        keptMessage(CHAT_ID, 'month', {keptAt: NOW_MS - 30 * DAY_MS}),
        {conversationId: CHANNEL_ID, id: '8', keptAt: NOW_MS, messagetype: 'Text', content: 'reply', fromDisplayNameInToken: 'Bob', composetime: '2026-10-21T07:12:44.0960000Z', versions: [
            {version: String(Date.parse('2026-10-21T07:12:44.096Z')), time: '2026-10-21T07:12:44.096Z', messagetype: 'Text', content: 'reply'},
        ]},
    ]);
    assert.ok(env.indexedDB.connections.every(connection => connection.closed));
    assert.deepEqual(plain(await env.teamsGraph({action: 'keep'})), {ok: true, result: {kept: 0}});
    assert.deepEqual(env.requests, []);
});

test('reads the text kept before a message was deleted and keeps the messages it reads', async () => {
    const env = environment({routes: {
        [`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {messages: [
            message('3', {content: '', properties: {deletetime: 1}}),
            message('2', {content: '', properties: {deletetime: 1}}),
            message('1', {messagetype: 'Text', content: 'a < b'}),
        ]}),
    }});
    env.indexedDB.seed([keptMessage(CHAT_ID, '3', {content: '<p>Oups, mauvais fil</p>', files: ['rapport.pdf']}), keptMessage(CHAT_ID, '4', {messagetype: 'Text', content: 'autre'})]);
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(plain(outcome.result.messages), [
        {id: '1', time: '2026-10-21T07:12:44.096Z', author: 'Alice', text: 'a < b'},
        {id: '2', time: '2026-10-21T07:12:44.096Z', author: 'Alice', deleted: true},
        {id: '3', time: '2026-10-21T07:12:44.096Z', author: 'Alice', deleted: true, html: '<p>Oups, mauvais fil</p>', files: [{name: 'rapport.pdf'}]},
    ]);
    assert.deepEqual(env.indexedDB.records().map(record => [record.id, record.content, record.keptAt]), [
        ['1', 'a < b', NOW_MS],
        ['3', '<p>Oups, mauvais fil</p>', NOW_MS - DAY_MS],
        ['4', 'autre', NOW_MS - DAY_MS],
    ]);
});

const DELETED_ATTRIBUTE = 'data-teams-assistant-deleted';

function messagePane(env, ids, conversationId = CHAT_ID) {
    const provider = fakeElement(env, 'div', {}, 'fui-FluentProvider r1');
    provider.backgroundColor = 'rgb(31, 31, 31)';
    const runway = fakeElement(env, 'div', {'data-tid': 'message-pane-list-runway'});
    runway.rect = {left: 468, width: 1438};
    const items = new Map();
    ids.forEach(id => {
        const item = fakeElement(env, 'div', {}, 'fui-Flex');
        if (id) {
            const message = fakeElement(env, 'div', {'data-mid': id});
            const body = fakeElement(env, 'div', {'data-tid': 'chat-pane-message'});
            body.rect = {left: 528, width: 1350};
            message.append(body);
            item.append(message);
            items.set(id, item);
        }
        runway.append(item);
    });
    provider.append(runway);
    env.document.body.append(provider);
    env.setDisplayed([threadElement(conversationId, 'chat')], null);
    return {runway, items};
}

async function refreshPane(env) {
    await settle();
    env.window.__teamsAssistantDeletedMessages.observer.callback([]);
    const pending = pendingTimers(env, 500);
    assert.ok(pending.length <= 1);
    pending.forEach(timer => {
        env.timers[env.timers.indexOf(timer)] = null;
        timer.callback();
    });
    await settle();
}

function paneLayout(runway) {
    return runway.children.map(child => child.getAttribute(DELETED_ATTRIBUTE) ?? child.querySelector('[data-mid]')?.getAttribute('data-mid') ?? 'separator');
}

function messageRoute(id, properties = {}) {
    return [`GET ${conversationUrl(CHAT_ID)}/messages/${id}`, jsonResponse(200, {id, messagetype: 'RichText/Html', content: properties.deletetime ? '' : `<p>${id}</p>`, properties})];
}

test('shows greyed in the conversation, at their place, the messages deleted after Teams delivered them', async () => {
    const deleted = {deletetime: String(NOW_MS)};
    const env = environment({themeVariables: DARK_THEME, routes: Object.fromEntries([
        messageRoute('1796000000250', deleted), messageRoute('1796000000300', deleted), messageRoute('1796000000350'),
        messageRoute('1796000000400', deleted), messageRoute('1796000000450', deleted),
    ])});
    env.indexedDB.seed([
        keptMessage(CHAT_ID, '1796000000100'),
        keptMessage(CHAT_ID, '1796000000200'),
        keptMessage(CHAT_ID, '1796000000250', {content: '<p>Premier message supprim\u00E9</p>', composetime: COMPOSE_TIME}),
        keptMessage(CHAT_ID, '1796000000300'),
        keptMessage(CHAT_ID, '1796000000350'),
        keptMessage(CHAT_ID, '1796000000400', {messagetype: 'Text', content: 'a < b', files: ['rapport.pdf']}),
        keptMessage(CHAT_ID, '1796000000450'),
        keptMessage(CHANNEL_ID, '1796000000260'),
    ]);
    const {runway, items} = messagePane(env, ['1796000000200', null, '1796000000300', '1796000000350']);
    items.get('1796000000350').remove();
    await refreshPane(env);
    assert.deepEqual(chatReads(env).map(request => request.url.split('/').at(-1)), ['1796000000250', '1796000000350', '1796000000400', '1796000000450']);
    assert.deepEqual(paneLayout(runway), ['1796000000200', 'separator', '1796000000250', '1796000000300', '1796000000400', '1796000000450']);
    const block = runway.children[2];
    assert.equal(block.style.cssText, 'padding:2px 24px 6px 60px;');
    const time = new Date(COMPOSE_TIME).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'});
    const [header, frame] = block.children[0].children;
    assert.equal(header.textContent, `Message supprim\u00E9 \u00B7 Alice \u00B7 ${time}`);
    assert.match(header.style.cssText, /font-style:italic;color:#adadad;/);
    assert.deepEqual([frame.getAttribute('sandbox'), frame.getAttribute('tabindex'), frame.title], ['allow-same-origin', '-1', `Message supprim\u00E9 \u00B7 Alice \u00B7 ${time}`]);
    assert.match(frame.style.cssText, /background:rgb\(31, 31, 31\);/);
    const page = env.blobs[0].content;
    assert.match(page, /body\{min-height:0;padding:0;background:rgb\(31, 31, 31\);color:#adadad;/);
    assert.ok(page.endsWith('<body><p>Premier message supprim\u00E9</p></body></html>'));
    assert.ok(env.blobs[1].content.endsWith('<body>a &lt; b</body></html>'));
    assert.match(page, /img\{opacity:\.6\}<\/style>/);
    const withFile = runway.children[4];
    assert.deepEqual(withFile.children.slice(1).map(node => [node.textContent, node.style.cssText]), [['\u{1F4CE} rapport.pdf', 'margin:2px 0 0;font-size:12px;color:#adadad;']]);
    assert.equal(block.children.length, 1);
    loadFrame(env, block, 48);
    assert.equal(frame.style.height, '48px');
    await refreshPane(env);
    assert.equal(chatReads(env).length, 4);
    assert.equal(runway.children[2], block);
    items.get('1796000000300').remove();
    await refreshPane(env);
    assert.deepEqual(chatReads(env).map(request => request.url.split('/').at(-1)).slice(4), ['1796000000300', '1796000000350']);
    assert.deepEqual(paneLayout(runway), ['1796000000200', 'separator', '1796000000250', '1796000000300', '1796000000400', '1796000000450']);
    assert.equal(runway.children[2], block);
    assert.deepEqual(env.revoked, []);
    assert.deepEqual(env.warnings, []);
});

test('shows the deleted messages as soon as it is installed, then takes them away from a channel', async () => {
    const env = environment({themeVariables: DARK_THEME, routes: Object.fromEntries([messageRoute('1796000000250', {deletetime: String(NOW_MS)})])});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250'), keptMessage(CHANNEL_ID, '1796000000250')]);
    const {runway} = messagePane(env, ['1796000000200']);
    await settle();
    env.reinstall();
    await settle();
    assert.deepEqual(paneLayout(runway), ['1796000000200', '1796000000250']);
    env.setDisplayed([threadElement(CHANNEL_ID, 'topic')], null);
    await refreshPane(env);
    assert.deepEqual(paneLayout(runway), ['1796000000200']);
    assert.deepEqual(env.revoked, ['blob:preview-1']);
    assert.equal(chatReads(env).length, 1);
    assert.equal(env.requests.filter(request => request.url.includes('/messages/')).length, 1);
});

test('reports in the console the deleted messages it could not check, without asking again until the conversation changes', async () => {
    const env = environment({routes: {[`GET ${conversationUrl(CHAT_ID)}/messages/1796000000250`]: jsonResponse(500, {message: 'boom'})}});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250')]);
    const {runway, items} = messagePane(env, ['1796000000200', '1796000000300']);
    items.get('1796000000300').remove();
    await refreshPane(env);
    await refreshPane(env);
    assert.deepEqual(paneLayout(runway), ['1796000000200']);
    assert.equal(chatReads(env).length, 1);
    assert.equal(env.warnings.length, 1);
    assert.match(env.warnings[0], /^Deleted messages unavailable: /);
});

test('keeps the images Teams hosts in the kept messages, refreshes them without a download and forgets them after 30 days', async () => {
    const hosted = id => `https://eu-api.asm.skype.com/v1/objects/0-weu-d13-${id}/views/imgo`;
    const image = id => `<p><img itemtype="http://schema.skype.com/AMSImage" src="${hosted(id)}" alt="image"></p>`;
    const env = environment({routes: {
        [`GET ${hosted('new')}`]: imageResponse(200, 'image/png', [1, 2, 3]),
        [`GET ${hosted('gone')}`]: imageResponse(404, 'application/json'),
    }});
    env.indexedDB.seed([]);
    env.indexedDB.seedImages([
        {url: hosted('known'), contentType: 'image/gif', data: 'R0lG', keptAt: NOW_MS - DAY_MS},
        {url: hosted('expired'), contentType: 'image/png', data: 'AA==', keptAt: NOW_MS - 30 * DAY_MS - 1},
    ]);
    await env.teamsGraph({action: 'keep', messages: [
        {conversationId: CHAT_ID, message: message('1', {content: image('new') + image('known') + image('new')})},
        {conversationId: CHAT_ID, message: message('2', {content: image('gone') + '<img src="https://example.com/a.png">'})},
    ]});
    await settle();
    assert.deepEqual(env.requests.filter(request => request.url.includes('.asm.skype.com')).map(request => [request.url, request.headers.Authorization]).sort(), [
        [hosted('gone'), 'Bearer chat-token'], [hosted('new'), 'Bearer chat-token'],
    ]);
    assert.deepEqual(env.indexedDB.images(), [
        {url: hosted('known'), contentType: 'image/gif', data: 'R0lG', keptAt: NOW_MS},
        {url: hosted('new'), contentType: 'image/png', data: 'AQID', keptAt: NOW_MS},
    ]);
    assert.deepEqual(env.warnings, ['Kept images unavailable: Teams image download failed with HTTP 404']);
    const before = env.requests.length;
    assert.deepEqual(plain(await env.teamsGraph({action: 'images', urls: [hosted('new'), hosted('known')]})), {ok: true, result: [
        {contentType: 'image/png', data: 'AQID'}, {contentType: 'image/gif', data: 'R0lG'},
    ]});
    assert.equal(env.requests.length, before);
    assert.ok(env.indexedDB.connections.every(connection => connection.closed));
});

function edit(id, version, content, extra = {}) {
    return message(id, {content, version: String(version), properties: {edittime: String(version)}, ...extra});
}

test('keeps each distinct version of a message, in version order, whatever order they arrive in', async () => {
    const env = environment();
    await env.teamsGraph({action: 'keep', messages: [
        {conversationId: CHAT_ID, message: edit('5', NOW_MS + 2000, '<p>v3</p>')},
        {conversationId: CHAT_ID, message: message('5', {content: '<p>v1</p>', version: String(NOW_MS)})},
        {conversationId: CHAT_ID, message: edit('5', NOW_MS + 3000, '<p>v3</p>')},
    ]});
    await env.teamsGraph({action: 'keep', messages: [{conversationId: CHAT_ID, message: edit('5', NOW_MS + 1000, '<p>v2</p>')}]});
    await settle();
    const [record] = env.indexedDB.records();
    assert.equal(record.content, '<p>v3</p>');
    assert.deepEqual(record.versions.map(version => [version.version, version.time, version.content]), [
        [String(NOW_MS), '2026-10-21T07:12:44.096Z', '<p>v1</p>'],
        [String(NOW_MS + 1000), new Date(NOW_MS + 1000).toISOString(), '<p>v2</p>'],
        [String(NOW_MS + 2000), new Date(NOW_MS + 2000).toISOString(), '<p>v3</p>'],
    ]);
});

test('reads the previous versions of an edited or deleted message', async () => {
    const env = environment({routes: {
        [`GET ${messagesUrl(CHAT_ID)}`]: jsonResponse(200, {messages: [
            message('2', {content: '', properties: {deletetime: 1}}),
            edit('1', NOW_MS + 1000, 'v2', {messagetype: 'Text'}),
        ]}),
    }});
    env.indexedDB.seed([
        keptMessage(CHAT_ID, '1', {messagetype: 'Text', content: 'v1', versions: [{version: String(NOW_MS), time: COMPOSE_TIME, messagetype: 'Text', content: 'v1'}]}),
        keptMessage(CHAT_ID, '2', {content: '<p>b</p>', versions: [
            {version: '1', time: COMPOSE_TIME, messagetype: 'RichText/Html', content: '<p>a</p>'},
            {version: '2', time: '2026-12-09T16:06:00.000Z', messagetype: 'RichText/Html', content: '<p>b</p>'},
        ]}),
    ]);
    const outcome = await env.teamsGraph({action: 'read', conversationId: CHAT_ID});
    assert.equal(outcome.ok, true, outcome.error);
    assert.deepEqual(plain(outcome.result.messages), [
        {id: '1', time: '2026-10-21T07:12:44.096Z', author: 'Alice', edited: true, text: 'v2', history: [{time: COMPOSE_TIME, text: 'v1'}]},
        {id: '2', time: '2026-10-21T07:12:44.096Z', author: 'Alice', deleted: true, html: '<p>b</p>', history: [{time: COMPOSE_TIME, html: '<p>a</p>'}]},
    ]);
});

function historyVersions(versions) {
    return versions.map(([version, content]) => ({version: String(version), time: new Date(version).toISOString(), messagetype: 'RichText/Html', content}));
}

test('offers under an edited message of the conversation its previous versions, shown greyed on demand', async () => {
    const env = environment({themeVariables: DARK_THEME, routes: Object.fromEntries([messageRoute('1796000000300', {deletetime: String(NOW_MS)})])});
    env.indexedDB.seed([
        keptMessage(CHAT_ID, '1796000000200', {content: '<p>v3</p>', versions: historyVersions([[NOW_MS, '<p>v1</p>'], [NOW_MS + 1000, '<p>v2</p>'], [NOW_MS + 2000, '<p>v3</p>']])}),
        keptMessage(CHAT_ID, '1796000000250', {versions: historyVersions([[NOW_MS, '<p>1796000000250</p>']])}),
        keptMessage(CHAT_ID, '1796000000300', {content: '<p>b</p>', versions: historyVersions([[NOW_MS, '<p>a</p>'], [NOW_MS + 1000, '<p>b</p>']])}),
    ]);
    const {runway} = messagePane(env, ['1796000000200', '1796000000250']);
    await refreshPane(env);
    const layout = () => runway.children.map(child => child.getAttribute('data-teams-assistant-history') ?? child.getAttribute(DELETED_ATTRIBUTE) ?? child.querySelector('[data-mid]').getAttribute('data-mid'));
    assert.deepEqual(layout(), ['1796000000200', '1796000000200;3', '1796000000250', '1796000000300']);
    const history = runway.children[1];
    assert.equal(history.style.cssText, 'padding:0 24px 6px 60px;');
    const [button, list] = history.children[0].children;
    assert.deepEqual([button.tagName, button.type, button.className, button.textContent, button.getAttribute('aria-expanded'), list.hidden],
        ['BUTTON', 'button', 'teams-assistant-history-toggle', 'Versions précédentes (2)', 'false', true]);
    const styles = env.document.getElementById('teams-assistant-thread-styles');
    assert.match(styles.textContent, /:hover\{.*\}.*:focus-visible\{outline:2px solid .*:disabled\{/);
    assert.equal(env.blobs.length, 1);
    button.dispatch('click');
    assert.deepEqual([button.getAttribute('aria-expanded'), list.hidden], ['true', false]);
    const time = version => new Date(version).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'});
    assert.deepEqual(list.children.map(version => version.children[0].textContent), [`Version du ${time(NOW_MS + 1000)}`, `Version du ${time(NOW_MS)}`]);
    assert.deepEqual(env.blobs.slice(1).map(blob => blob.content.match(/<body>(.*)<\/body>/)[1]), ['<p>v2</p>', '<p>v1</p>']);
    button.dispatch('click');
    button.dispatch('click');
    assert.equal(env.blobs.length, 3);
    const deleted = runway.children[3];
    assert.deepEqual(deleted.children[1].children[0].textContent, 'Versions précédentes (1)');
    await refreshPane(env);
    assert.equal(runway.children[1], history);
    await env.teamsGraph({action: 'keep', messages: [{conversationId: CHAT_ID, message: edit('1796000000200', NOW_MS + 3000, '<p>v4</p>')}]});
    await refreshPane(env);
    assert.deepEqual(layout(), ['1796000000200', '1796000000200;4', '1796000000250', '1796000000300']);
    assert.notEqual(runway.children[1], history);
    assert.deepEqual(env.revoked, ['blob:preview-2', 'blob:preview-3']);
    assert.equal(env.document.head.children.length, 1);
});

test('stores the images kept on another machine and names those still missing', async () => {
    const hosted = id => `https://eu-api.asm.skype.com/v1/objects/0-weu-d13-${id}/views/imgo`;
    const env = environment();
    const stored = await env.teamsGraph({action: 'storeImages', images: [
        {url: hosted('a'), contentType: 'image/png', data: 'AQID'},
        {url: 'https://example.com/b.png', contentType: 'image/png', data: 'AA=='},
        {url: hosted('c'), contentType: 'text/html', data: 'AA=='},
        {url: hosted('d'), contentType: 'image/png'},
        null,
    ]});
    assert.deepEqual(plain(stored), {ok: true, result: {stored: 1}});
    assert.deepEqual(env.indexedDB.images(), [{url: hosted('a'), contentType: 'image/png', data: 'AQID', keptAt: NOW_MS}]);
    assert.deepEqual(plain(await env.teamsGraph({action: 'missingImages', urls: [hosted('a'), hosted('b')]})), {ok: true, result: [hosted('b')]});
    assert.deepEqual(plain(await env.teamsGraph({action: 'missingImages'})), {ok: true, result: []});
    assert.deepEqual(env.requests, []);
});

test('replaces the blocks of an older page code when installed', async () => {
    const env = environment();
    const old = fakeElement(env, 'div', {[DELETED_ATTRIBUTE]: '1'});
    env.document.body.append(old);
    const observer = new FakeMutationObserver(() => {});
    env.window.__teamsAssistantDeletedMessages = {observer, blocks: new Map([['1', {block: old, url: 'blob:old'}]])};
    env.reinstall();
    await settle();
    assert.equal(observer.disconnected, true);
    assert.equal(old.parent, null);
    assert.equal(env.window.__teamsAssistantDeletedMessages.format, 2);
    assert.equal(env.window.__teamsAssistantDeletedMessages.histories.size, 0);
});

test('keeps a deleted message before the day separator of a later day', async () => {
    const env = environment({routes: Object.fromEntries([messageRoute('1796000000250', {deletetime: String(NOW_MS)})])});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250')]);
    const {runway} = messagePane(env, ['1796000000200', null, String(1796000000200 + 2 * DAY_MS)]);
    await refreshPane(env);
    assert.deepEqual(paneLayout(runway), ['1796000000200', '1796000000250', 'separator', String(1796000000200 + 2 * DAY_MS)]);
});

function headerToolbar(env) {
    const toolbar = fakeElement(env, 'div', {'data-tid': 'entity-header-toolbar'});
    toolbar.append(fakeElement(env, 'button', {'data-tid': 'chat-header-find-in-chat-search'}));
    env.document.body.append(toolbar);
    return toolbar;
}

const KEPT_TOGGLE = 'teams-assistant-kept-toggle';

function toggleState(button) {
    return [button.getAttribute('aria-label'), button.getAttribute('aria-pressed'), button.title, button.textContent];
}

test('a button of the conversation header hides or shows the deleted messages, and remembers the choice', async () => {
    const deleted = {deletetime: String(NOW_MS)};
    const env = environment({routes: Object.fromEntries([messageRoute('1796000000250', deleted), messageRoute('1796000000350', deleted)])});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250'), keptMessage(CHAT_ID, '1796000000350')]);
    const toolbar = headerToolbar(env);
    const {runway} = messagePane(env, ['1796000000200', '1796000000300']);
    await refreshPane(env);
    const button = toolbar.children[0];
    assert.equal(button.id, KEPT_TOGGLE);
    assert.deepEqual([button.tagName, button.type], ['BUTTON', 'button']);
    assert.deepEqual(toggleState(button), ['Messages supprimés et versions précédentes (2)', 'true', 'Masquer les messages supprimés et les versions précédentes', '2']);
    const [icon] = button.children;
    assert.deepEqual([icon.tagName, icon.getAttribute('aria-hidden'), icon.children[1].getAttribute('class')], ['SVG', 'true', 'teams-assistant-kept-toggle-slash']);
    const styles = env.document.getElementById('teams-assistant-thread-styles').textContent;
    assert.match(styles, /#teams-assistant-kept-toggle\[aria-pressed="true"\] \.teams-assistant-kept-toggle-slash\{display:none\}/);
    assert.match(styles, /#teams-assistant-kept-toggle:hover\{.*#teams-assistant-kept-toggle:focus-visible\{outline:2px solid .*#teams-assistant-kept-toggle:disabled\{/);
    const blocks = () => runway.children.filter(child => child.hasAttribute(DELETED_ATTRIBUTE));
    assert.deepEqual(blocks().map(block => !!block.hidden), [false, false]);
    button.dispatch('click');
    assert.deepEqual(blocks().map(block => block.hidden), [true, true]);
    assert.deepEqual(toggleState(button), ['Messages supprimés et versions précédentes (2)', 'false', 'Afficher les messages supprimés et les versions précédentes', '2']);
    assert.deepEqual(env.writes, [['teams-assistant-kept-messages-hidden', '1']]);
    await refreshPane(env);
    assert.equal(toolbar.children[0], button);
    assert.deepEqual(blocks().map(block => block.hidden), [true, true]);
    button.dispatch('click');
    assert.deepEqual(blocks().map(block => block.hidden), [false, false]);
    assert.deepEqual(toggleState(button), ['Messages supprimés et versions précédentes (2)', 'true', 'Masquer les messages supprimés et les versions précédentes', '2']);
    assert.deepEqual(env.writes.slice(1), [['teams-assistant-kept-messages-hidden', null]]);
    const frame = loadFrame(env, blocks()[0], 30);
    frame.style.height = '0px';
    await settle();
    env.reinstall();
    await settle();
    assert.equal(frame.style.height, '30px');
});

test('the deleted messages stay hidden after a reload when they were hidden, and the button follows the header Teams redraws', async () => {
    const deleted = {deletetime: String(NOW_MS)};
    const env = environment({storage: [['teams-assistant-kept-messages-hidden', '1']], routes: Object.fromEntries([messageRoute('1796000000250', deleted)])});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250')]);
    const first = headerToolbar(env);
    const {runway} = messagePane(env, ['1796000000200', '1796000000300']);
    await refreshPane(env);
    const block = runway.children.find(child => child.hasAttribute(DELETED_ATTRIBUTE));
    assert.equal(block.hidden, true);
    assert.deepEqual(toggleState(first.children[0]), ['Messages supprimés et versions précédentes (1)', 'false', 'Afficher les messages supprimés et les versions précédentes', '1']);
    const frame = loadFrame(env, block, 0);
    assert.equal(frame.style.height, '0px');
    frame.contentDocument.documentElement.scrollHeight = 48;
    first.children[0].dispatch('click');
    assert.deepEqual([block.hidden, frame.style.height], [false, '48px']);
    first.children[0].dispatch('click');
    assert.equal(block.hidden, true);
    first.remove();
    const second = headerToolbar(env);
    await refreshPane(env);
    assert.deepEqual([second.children.length, second.children[0].id, first.children.length], [2, KEPT_TOGGLE, 1]);
    assert.equal(env.document.getElementById(KEPT_TOGGLE), second.children[0]);
    await settle();
    env.reinstall();
    await settle();
    assert.deepEqual([second.children.length, second.children[0].id], [2, KEPT_TOGGLE]);
    assert.equal(runway.children.find(child => child.hasAttribute(DELETED_ATTRIBUTE)).hidden, true);
});

test('the header has no button in a conversation without deleted or edited message, or outside a chat', async () => {
    const env = environment({routes: Object.fromEntries([messageRoute('1796000000250', {deletetime: String(NOW_MS)})])});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000250')]);
    const toolbar = headerToolbar(env);
    const {runway} = messagePane(env, ['1796000000200', '1796000000300']);
    await refreshPane(env);
    assert.equal(toolbar.children[0].id, KEPT_TOGGLE);
    runway.parent.remove();
    messagePane(env, ['1796000000400', '1796000000500'], '19:other@unq.gbl.spaces');
    await refreshPane(env);
    assert.deepEqual(toolbar.children.map(child => child.id ?? null), [null]);
    env.document.body.children.filter(child => child !== toolbar).forEach(child => child.remove());
    await refreshPane(env);
    assert.equal(env.document.getElementById(KEPT_TOGGLE), null);
});

test('the header button also hides or shows the previous versions of the edited messages, alone in a chat without deleted message', async () => {
    const env = environment();
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000200', {content: '<p>b</p>', versions: historyVersions([[NOW_MS, '<p>a</p>'], [NOW_MS + 1000, '<p>b</p>']])})]);
    const toolbar = headerToolbar(env);
    const {runway} = messagePane(env, ['1796000000200', '1796000000300']);
    await refreshPane(env);
    const history = runway.children[1];
    assert.equal(history.getAttribute('data-teams-assistant-history'), '1796000000200;2');
    const button = toolbar.children[0];
    assert.deepEqual(toggleState(button), ['Messages supprimés et versions précédentes (1)', 'true', 'Masquer les messages supprimés et les versions précédentes', '1']);
    button.dispatch('click');
    assert.equal(history.hidden, true);
    history.children[0].children[0].dispatch('click');
    const frame = loadFrame(env, history, 0);
    frame.contentDocument.documentElement.scrollHeight = 36;
    button.dispatch('click');
    assert.deepEqual([history.hidden, frame.style.height], [false, '36px']);
});

test('the previous versions are hidden from the start when the choice was to hide them', async () => {
    const env = environment({storage: [['teams-assistant-kept-messages-hidden', '1']]});
    env.indexedDB.seed([keptMessage(CHAT_ID, '1796000000200', {content: '<p>b</p>', versions: historyVersions([[NOW_MS, '<p>a</p>'], [NOW_MS + 1000, '<p>b</p>']])})]);
    const toolbar = headerToolbar(env);
    const {runway} = messagePane(env, ['1796000000200', '1796000000300']);
    await refreshPane(env);
    assert.deepEqual([runway.children[1].getAttribute('data-teams-assistant-history'), runway.children[1].hidden], ['1796000000200;2', true]);
    assert.equal(toolbar.children[0].getAttribute('aria-pressed'), 'false');
});

