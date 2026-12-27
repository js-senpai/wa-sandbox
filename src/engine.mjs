import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const PHONE_ID = '10001';
export const ACCOUNT_ID = '20001';
export const USER = '15550100100';
export const TYPES = ['text','image','video','audio','document','sticker','location','contacts','interactive','template','reaction','button'];

// structuredClone preserves platform objects but turns Node Buffers into Uint8Arrays.
// Restore Buffer values without altering the rest of the structured clone contract.
function cloneMessage(value) {
  const copy = structuredClone(value);
  const seen = new WeakMap();
  const restore = (source, target) => {
    if (source === null || typeof source !== 'object') return target;
    if (seen.has(source)) return seen.get(source);
    if (target === null || typeof target !== 'object') return target;
    if (Buffer.isBuffer(source)) {
      if (!(target instanceof Uint8Array) || source.length !== target.length || !source.equals(target)) return target;
      const buffer = Buffer.from(target.buffer, target.byteOffset, target.byteLength);
      seen.set(source, buffer);
      return buffer;
    }
    seen.set(source, target);
    // Leave collection clones untouched: getters can mutate the source during cloning.
    if (Array.isArray(target) || Object.getPrototypeOf(target) === Object.prototype || Object.getPrototypeOf(target) === null) {
      for (const key of Object.keys(target)) {
        const descriptor = Object.getOwnPropertyDescriptor(source,key);
        if (descriptor && 'value' in descriptor) target[key] = restore(descriptor.value,target[key]);
      }
    }
    return target;
  };
  return restore(value, copy);
}

export class ApiError extends Error {
  constructor(message, status = 400, code = 100) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class Engine extends EventEmitter {
  constructor({ database = ':memory:', now = Date.now() } = {}) {
    super();
    this.db = new DatabaseSync(database);
    this.db.exec('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS state_revision (key TEXT PRIMARY KEY, revision INTEGER NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS webhook_outbox (position INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, sequence INTEGER NOT NULL, payload TEXT NOT NULL, target TEXT, fallback_target TEXT, attempts INTEGER NOT NULL DEFAULT 0)');
    this.db.exec('CREATE TABLE IF NOT EXISTS webhook_deliveries (position INTEGER PRIMARY KEY AUTOINCREMENT, record TEXT NOT NULL)');
    this.db.prepare('INSERT OR IGNORE INTO state_revision VALUES (?, ?)').run('session', 0);
    const persisted = this.db.prepare('SELECT value FROM state WHERE key=?').get('session')?.value ?? null;
    this.revision = this.db.prepare('SELECT revision FROM state_revision WHERE key=?').get('session').revision;
    this.persisted = persisted;
    this.state = JSON.parse(persisted ?? 'null') ?? {
      now, messages: [], events: [], templates: [], media: {}, failure: null, sequence: 0,
    };
    this.initialState = JSON.stringify(this.state);
    this.outboxForEvents = null;
    this.pendingEvents = [];
    this.dispatching = false;
  }
  save(events = [], {clearOutbox = false} = {}) {
    let inTransaction = false;
    try {
      const next = JSON.stringify(this.state);
      this.db.exec('BEGIN IMMEDIATE');
      inTransaction = true;
      const persisted = this.db.prepare('SELECT value FROM state WHERE key=?').get('session')?.value ?? null;
      const revision = this.db.prepare('SELECT revision FROM state_revision WHERE key=?').get('session').revision;
      if (revision !== this.revision || persisted !== this.persisted) {
        this.db.exec('ROLLBACK');
        inTransaction = false;
        this.persisted = persisted;
        this.revision = revision;
        this.state = JSON.parse(persisted ?? this.initialState);
        throw new ApiError('Sandbox state changed in another engine; retry the operation', 409, 409);
      }
      if (clearOutbox) {
        this.db.exec('DELETE FROM webhook_outbox');
        this.db.exec('DELETE FROM webhook_deliveries');
      }
      const outbox = this.outboxForEvents?.(events) ?? [];
      const insertWebhook = this.db.prepare('INSERT INTO webhook_outbox (id, sequence, payload, fallback_target) VALUES (?, ?, ?, ?)');
      for (const item of outbox) insertWebhook.run(item.id, item.sequence, item.payload, item.fallbackTarget);
      this.db.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)').run('session', next);
      this.db.prepare('UPDATE state_revision SET revision=revision+1 WHERE key=?').run('session');
      this.db.exec('COMMIT');
      inTransaction = false;
      this.persisted = next;
      this.revision++;
    } catch (error) {
      if (inTransaction) this.db.exec('ROLLBACK');
      if (!(error instanceof ApiError && error.status === 409)) this.state = JSON.parse(this.persisted ?? this.initialState);
      throw error;
    }
  }
  advance(ms) {
    if (!Number.isSafeInteger(ms) || ms < 0) throw new ApiError('Invalid time interval');
    this.state.now += ms;
    this.save();
    return this.state.now;
  }
  emitEvent(kind, value) {
    const event = { sequence: ++this.state.sequence, time: this.state.now, kind, value: structuredClone(value) };
    this.state.events.push(event);
    this.save([event]);
    this.dispatchEvents([event]);
    return structuredClone(event);
  }
  dispatchEvents(events) {
    this.pendingEvents.push(...events);
    if (this.dispatching) return;
    this.dispatching = true;
    let firstError;
    try {
      while (this.pendingEvents.length) {
        const event = this.pendingEvents.shift();
        for (const listener of this.rawListeners('event')) {
          try { listener.call(this, structuredClone(event)); }
          catch (error) { firstError ??= error; }
        }
      }
    } finally { this.dispatching = false; }
    if (firstError) throw firstError;
  }
  message(direction, payload) {
    if (!payload || typeof payload !== 'object') throw new ApiError('Message body required');
    if (payload.type === undefined && payload.text === undefined && TYPES.some(type => type !== 'text' && payload[type] !== undefined)) throw new ApiError('Message type required for non-text content');
    const { type = 'text' } = payload;
    if (!TYPES.includes(type)) throw new ApiError('Unsupported message type');
    if (type === 'text' && (typeof payload.text?.body !== 'string' || !payload.text.body.trim())) throw new ApiError('Text body required');
    if (type !== 'text' && payload[type] == null) throw new ApiError('Missing message content');
    const peer = String(direction === 'inbound' ? payload.from ?? USER : payload.to ?? '');
    if (!peer || !/^[0-9]{5,20}$/.test(peer)) throw new ApiError('Synthetic recipient required');
    if (direction === 'outbound' && this.state.failure) {
      const failure = this.state.failure;
      this.state.failure = null;
      this.emitEvent('failure', failure);
      throw new ApiError(failure.message ?? 'Simulated failure', failure.status ?? 429, failure.code ?? 130429);
    }
    const message = { ...cloneMessage(payload), id: 'wamid.sandbox.' + randomUUID(), type, direction, peer, timestamp: String(Math.floor(this.state.now / 1000)), status: direction === 'outbound' ? 'sent' : 'received' };
    this.state.messages.push(message);
    const values = [['message', message]];
    if (direction === 'outbound') values.push(['status', { id: message.id, recipient_id: peer, status: 'sent', timestamp: message.timestamp }]);
    const events = values.map(([kind, value]) => ({ sequence: ++this.state.sequence, time: this.state.now, kind, value: structuredClone(value) }));
    this.state.events.push(...events);
    this.save(events);
    this.dispatchEvents(events);
    return cloneMessage(message);
  }
  status(id, status, errors) {
    const message = this.state.messages.find(item => item.id === id && item.direction === 'outbound');
    if (!message) throw new ApiError('Message not found', 404);
    if (errors !== undefined && (status !== 'failed' || !Array.isArray(errors) || !errors.length || errors.some(error => !error || typeof error !== 'object' || Array.isArray(error)))) throw new ApiError('Errors must be a non-empty array of objects for failed status');
    const progression = ['sent','delivered','read'];
    if (![...progression,'failed'].includes(status) || message.status === 'failed' || message.status === 'read' || (status !== 'failed' && progression.indexOf(status) <= progression.indexOf(message.status))) throw new ApiError('Invalid status transition');
    message.status = status;
    return this.emitEvent('status', { id, recipient_id: message.peer, status, timestamp: String(Math.floor(this.state.now / 1000)), ...(status === 'failed' ? { errors: errors ?? [{code: 131000, title: 'Simulated failure'}] } : {}) });
  }
  reset() {
    this.state = { now: this.state.now, messages: [], events: [], templates: [], media: {}, sequence: 0, failure: null };
    this.save([], {clearOutbox:true});
  }
  close() { this.db.close(); }
}
export function webhook(event) {
  const value = { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550100001', phone_number_id: PHONE_ID } };
  if (event.kind === 'message' && event.value.direction === 'inbound') {
    const { direction, peer, status, to, ...message } = event.value;
    value.contacts = [{ wa_id: peer, profile: { name: 'Sandbox contact' } }];
    value.messages = [{ ...message, from: peer }];
  } else if (event.kind === 'status') {
    if (event.value.status === 'read' && !event.value.recipient_id) return null;
    value.statuses = [event.value];
  } else return null;
  return { object: 'whatsapp_business_account', entry: [{ id: ACCOUNT_ID, changes: [{ field: 'messages', value }] }] };
}
