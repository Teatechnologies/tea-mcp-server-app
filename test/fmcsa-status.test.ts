// Run with `npm test` (Node's built-in test runner; Node 22.6+ strips the TypeScript types).
import { test } from "node:test";
import assert from "node:assert/strict";
import { decideAuthority, parseMotusStatus, summarizeLiveStatus, LEGACY_LABEL } from "../src/fmcsa-status.ts";

const qc = (over: Record<string, unknown> = {}) => ({
	statusCode: "A",
	allowedToOperate: "Y",
	commonAuthorityStatus: null,
	contractAuthorityStatus: null,
	brokerAuthorityStatus: null,
	...over,
});

const motus = (over: Record<string, unknown> = {}) =>
	parseMotusStatus({
		found: true,
		carrier: null,
		broker: null,
		forwarder: null,
		carrierStatus: null,
		brokerStatus: null,
		docket: null,
		dockets: [],
		lastChange: null,
		source: "FMCSA Motus registry (hub mirror)",
		...over,
	});

test("parseMotusStatus: error bodies and odd shapes mean no Motus answer", () => {
	assert.equal(parseMotusStatus(null), null);
	assert.equal(parseMotusStatus({ code: "PGRST202", message: "Could not find the function" }), null);
	assert.equal(parseMotusStatus([]), null);
	assert.equal(parseMotusStatus("oops"), null);
	const none = parseMotusStatus({ found: false, carrier: null, broker: null, dockets: [] });
	assert.ok(none);
	assert.equal(none.found, false);
});

test("3555514: Motus suspension beats the frozen legacy 'active'", () => {
	const m = motus({
		carrier: "I",
		carrierStatus: "Inactive",
		docket: "MC1229327",
		dockets: [{ docket: "MC1229327", type: "Motor Carrier of Property", status: "Inactive", reason: "Involuntary Suspension - insurance cancellation", since: "2026-11-02" }],
		lastChange: { docket: "MC1229327", type: "Motor Carrier of Property", status: "Inactive", reason: "Involuntary Suspension - insurance cancellation", date: "2026-11-02" },
	});
	const s = summarizeLiveStatus(qc({ commonAuthorityStatus: "A" }), m);
	assert.equal(s.authority.authorized, false);
	assert.match(s.authority.label, /^INACTIVE/);
	assert.equal(s.authoritySource, "motus");
	assert.match(s.source, /^FMCSA Motus registry \(MC1229327\); last change: Involuntary Suspension - insurance cancellation, 2026-11-02$/);
	assert.ok(s.legacy);
	assert.match(s.legacy, /frozen May 14, 2026\): carrier authority active/);
	assert.equal(s.notCleared, null);
});

test("6605111: new Motus grant with no QCMobile authority is ACTIVE and supplies the docket", () => {
	const m = motus({
		carrier: "A",
		carrierStatus: "Active",
		docket: "MC82631813",
		lastChange: { docket: "MC82631813", type: "Motor Carrier of Property", status: "Active", reason: "Granted", date: "2026-11-17" },
	});
	const s = summarizeLiveStatus(qc(), m);
	assert.equal(s.authority.authorized, true);
	assert.match(s.authority.label, /^ACTIVE/);
	assert.equal(s.motusDocket, "MC82631813");
	assert.match(s.source, /last change: Granted, 2026-11-17/);
	assert.match(s.legacy ?? "", /carrier authority no record/);
});

test("6396927: Motus broker only, no carrier docket anywhere -> broker authority only", () => {
	const m = motus({ broker: "A", brokerStatus: "Active", docket: "MC45872371" });
	const s = summarizeLiveStatus(qc(), m);
	assert.equal(s.authority.authorized, false);
	assert.match(s.authority.label, /^Broker authority only/);
	assert.equal(s.brokerAuthoritySource, "motus");
	assert.equal(s.authoritySource, null);
});

test("4330544 (LEEN TRANS): no Motus record -> legacy decides, inactive USDOT -> not cleared", () => {
	const s = summarizeLiveStatus(qc({ statusCode: "I", commonAuthorityStatus: "A" }), parseMotusStatus({ found: false, dockets: [] }));
	assert.equal(s.authoritySource, "fmcsa-legacy");
	assert.equal(s.authority.authorized, false);
	assert.ok(s.source.startsWith(LEGACY_LABEL));
	assert.equal(s.legacy, null);
	assert.match(s.notCleared ?? "", /^Not cleared: .*requires an active USDOT registration/);
});

test("Motus lookup failed -> legacy decides, labeled as legacy, no legacy-difference line", () => {
	const s = summarizeLiveStatus(qc({ commonAuthorityStatus: "A" }), null);
	assert.equal(s.authority.authorized, true);
	assert.equal(s.authoritySource, "fmcsa-legacy");
	assert.equal(s.source, `${LEGACY_LABEL} (QCMobile)`);
	assert.equal(s.legacy, null);
});

test("Motus carrier active on an out-of-service USDOT is still not cleared", () => {
	const s = summarizeLiveStatus(qc({ allowedToOperate: "N", oosDate: "2026-11-20" }), motus({ carrier: "A", docket: "MC1" }));
	assert.equal(s.authority.authorized, false);
	assert.match(s.notCleared ?? "", /^Not cleared: .*out-of-service order/);
});

test("Motus carrier active with unknown USDOT status is not confirmed", () => {
	const s = summarizeLiveStatus(qc({ statusCode: "" }), motus({ carrier: "A" }));
	assert.equal(s.authority.authorized, null);
	assert.match(s.notCleared ?? "", /^Not confirmed/);
});

test("Motus pending application reads PENDING, not 'none on file'", () => {
	const s = summarizeLiveStatus(qc(), motus({ carrier: "N", carrierStatus: "Pending" }));
	assert.equal(s.authority.authorized, false);
	assert.match(s.authority.label, /^PENDING/);
});

test("per kind: Motus carrier record, legacy broker record", () => {
	const d = decideAuthority({ common: "A", contract: null, broker: "A" }, motus({ carrier: "I" }));
	assert.deepEqual(
		{ carrier: d.carrier, broker: d.broker, cs: d.carrierSource, bs: d.brokerSource },
		{ carrier: "I", broker: "A", cs: "motus", bs: "fmcsa-legacy" },
	);
	const s = summarizeLiveStatus(qc({ commonAuthorityStatus: "A", brokerAuthorityStatus: "A" }), motus({ carrier: "I", docket: "MC9" }));
	assert.match(s.source, /Broker authority: FMCSA legacy record, frozen May 14, 2026/);
});

test("wording: never 'illegal' or \"can't run\"", () => {
	const cases = [
		summarizeLiveStatus(qc({ statusCode: "I", commonAuthorityStatus: "A" }), null),
		summarizeLiveStatus(qc({ allowedToOperate: "N", commonAuthorityStatus: "A" }), null),
		summarizeLiveStatus(qc({ statusCode: "I" }), motus({ carrier: "A" })),
	];
	for (const s of cases) {
		const text = JSON.stringify(s).toLowerCase();
		assert.ok(!text.includes("illegal"));
		assert.ok(!text.includes("can't run"));
	}
});
