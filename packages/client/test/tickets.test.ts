import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  MemoryTicketStore,
  emptyState,
  exportBackup,
  generateTicket,
  importBackup,
  initPoseidon,
  parseBackup,
  ticketFromSecrets,
} from "../src/index.js";
import { FileTicketStore } from "../src/node.js";

const POOL = "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";

test("generated tickets have consistent commitment/nullifier and pending status", async () => {
  await initPoseidon();
  const a = generateTicket();
  const b = generateTicket();
  assert.equal(a.status, "pending");
  assert.match(a.commitment, /^[0-9a-f]{64}$/);
  assert.notEqual(a.commitment, b.commitment);
  assert.notEqual(a.k, b.k);
});

test("memory store round-trips and isolates state", async () => {
  await initPoseidon();
  const store = new MemoryTicketStore(POOL);
  const state = await store.load();
  state.tickets.push(ticketFromSecrets(1000n, 2000n, 0));
  await store.save(state);
  const loaded = await store.load();
  assert.equal(loaded.tickets.length, 1);
  loaded.tickets[0]!.status = "spent";
  assert.equal((await store.load()).tickets[0]!.status, "unspent");
});

test("file store persists atomically with mode 600", async () => {
  await initPoseidon();
  const dir = mkdtempSync(join(tmpdir(), "shadowpass-tickets-"));
  const path = join(dir, "tickets.json");
  const store = new FileTicketStore(path, POOL);
  const state = await store.load();
  assert.equal(state.tickets.length, 0);
  state.tickets.push(ticketFromSecrets(1001n, 2001n, 5));
  state.leaves = ["ab".repeat(32)];
  await store.save(state);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const loaded = await new FileTicketStore(path, POOL).load();
  assert.equal(loaded.tickets[0]!.leafIndex, 5);
  assert.equal(loaded.leaves.length, 1);
});

test("backup export/import merges, preserves spent, rejects tampering", async () => {
  await initPoseidon();
  const state = emptyState(POOL);
  const t1 = ticketFromSecrets(1000n, 2000n, 0);
  const t2 = ticketFromSecrets(1001n, 2001n, 1);
  state.tickets.push(t1, t2);
  const backup = exportBackup(state);
  assert.equal(parseBackup(backup).tickets.length, 2);

  const fresh = emptyState(POOL);
  assert.deepEqual(importBackup(fresh, backup), { added: 2, total: 2 });
  // Re-import is a no-op; a spent mark in the backup wins over unspent.
  t1.status = "spent";
  importBackup(fresh, exportBackup(state));
  assert.equal(fresh.tickets.find((t) => t.commitment === t1.commitment)!.status, "spent");
  assert.equal(fresh.tickets.length, 2);

  const tampered = JSON.parse(backup);
  tampered.tickets[0].commitment = "00".repeat(32);
  assert.throws(() => parseBackup(JSON.stringify(tampered)), /integrity/);
  assert.throws(() => importBackup(emptyState("COTHER"), backup), /backup is for pool/);
});
