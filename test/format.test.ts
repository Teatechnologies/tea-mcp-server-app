// Run with `npm test` (Node's built-in test runner; Node 22.6+ strips the TypeScript types).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	ALERT_TYPES,
	prettyKey,
	renderAlerts,
	renderCarrierNetwork,
	renderNetworkSearch,
	renderOfficerNetwork,
	renderSafety,
	renderSanctions,
	renderSignals,
	renderTimeline,
	renderValue,
	renderVinDetail,
} from "../src/format.ts";

const text = (lines: string[]) => lines.join("\n");

// --- chameleon signals -------------------------------------------------------------------------------------

const wernerSignals = {
	known: true,
	chameleon_score: 100,
	signal_flags: ["ESTABLISHED_FLEET", "OFFICER_REVOKED", "VIN_REVOKED", "REINCARNATION", "BEHAVIORAL_VIOLATIONS"],
	officer_shared: 6,
	officer_shared_revoked: true,
	email_stack: 4,
	address_stack: 3,
	phone_stack: 2,
	vin_crossover_24m: 1114,
	reincarnation_alerts: 45,
	fleet_vins: 6041,
	fleet_declared: 9863,
	fleet_ratio: 0.61,
	tea_score: 42.7,
	tea_tier: "Review",
	successor_strength: "STRONG",
	successor_summary: "DOT 317494 E C M TRANSPORT LLC (PA), registered 1988-06-08: same officer + 1 shared truck or trailer",
};

test("an established fleet keeps every indicator and says how to read the score", () => {
	const out = text(renderSignals(wernerSignals, "", { legacyNote: "ESTABLISHED FLEET: 9863 trucks since 1974. Large fleets trade and lease trucks" }));
	assert.match(out, /Chameleon Score: 100 \(CRITICAL band; read the established-fleet note/);
	assert.match(out, /ESTABLISHED FLEET \(9,863 declared power units, registered since 1974\)/);
	assert.match(out, /not a finding that this carrier is a chameleon/);
	// Every indicator is still listed (annotate, do not suppress), with its meaning.
	for (const f of wernerSignals.signal_flags) assert.ok(out.includes(`- ${f}: `), f);
	assert.match(out, /BEHAVIORAL_VIOLATIONS: behavioral violations/);
	// The matched carrier is not called a successor on a fleet this size.
	assert.doesNotMatch(out, /Likely Successor/);
	assert.match(out, /Possible Related Carrier .*not a sign of a successor.*DOT 317494/);
});

test("a small carrier's strong match is still an indicator, not a finding", () => {
	const out = text(renderSignals({ ...wernerSignals, signal_flags: ["VIN_REVOKED"], chameleon_score: 80 }, ""));
	assert.match(out, /Chameleon Score: 80 \(CRITICAL\)/);
	assert.doesNotMatch(out, /ESTABLISHED FLEET/);
	assert.match(out, /Likely Successor \(an indicator to check, not a finding\)/);
});

test("a DOT outside the census is said plainly", () => {
	assert.deepEqual(renderSignals({ known: false }, "  "), ["  Not in the FMCSA census."]);
});

// --- scorecard safety --------------------------------------------------------------------------------------

test("the scorecard shows database counts for 24 months and all time", () => {
	const out = text(
		renderSafety({
			total_inspections: 23858,
			total_violations: 15239,
			total_oos: 3018,
			crash_count: 17824,
			recordable_crash_rate: 0.45,
			last_24_months: { window_start: "2024-12-19", inspections: 12173, clean_inspections: 7176, inspections_with_oos: 1435, violations: 8082, oos_violations: 1697, crashes: 695, fatal_crashes: 11, injury_crashes: 246, tow_crashes: 670 },
		}),
	);
	assert.match(out, /Safety, last 24 months \(since 2024-12-19\):/);
	assert.match(out, /Inspections: 12,173 \(1,435 with an out-of-service violation, 7,176 with no violation\)/);
	assert.match(out, /Crashes: 695 \(11 fatal, 246 injury, 670 tow-away\)/);
	assert.match(out, /Safety, all records on file:\n {2}Inspections: 23,858\n/);
	assert.match(out, /Crashes: 17,824\n/);
	assert.doesNotMatch(out, /fetch limit/);
});

test("a failed summary is unavailable, never zero, and an old 1000 is flagged", () => {
	const failed = text(renderSafety({ total_inspections: 23858, crash_count: null, last_24_months: null }));
	assert.match(failed, /last 24 months: unavailable right now/);
	assert.match(failed, /Crashes: unavailable/);
	const old = text(renderSafety({ total_inspections: 1000, total_violations: 720, total_oos: 139, crash_count: 1000 }));
	assert.match(old, /Inspections: 1,000 \(this is the fetch limit; the real number may be higher\)/);
	assert.match(old, /Crashes: 1,000 \(this is the fetch limit/);
});

// --- carrier_network ---------------------------------------------------------------------------------------

const netRow = (over: Record<string, unknown>) => ({
	source_dot: "3369665",
	connected_dot: "1",
	connected_name: "X",
	connected_city: "PHOENIX",
	connected_state: "AZ",
	connected_status: "A",
	connected_power_units: 10,
	connected_add_date: "19901121 0000",
	connection_type: "vin",
	connection_count: 1,
	sample_values: "",
	chameleon_signal: "",
	...over,
});

test("carrier_network groups links per carrier and never calls a name match a shared officer", () => {
	const rows = [
		netRow({ connected_dot: "428823", connected_name: "KNIGHT TRANSPORTATION INC", connected_power_units: 3200, connection_count: 5, sample_values: "1GRAP0620FT601429, 3H3V532C1KR270070, 3H3V532C7FT125088, 3H3V532K5NS344336", chameleon_signal: "HIGH: 5 shared VINs" }),
		netRow({ connected_dot: "1476069", connected_name: "GOSAL BROTHERS TRANSPORT INC", connected_city: "BRAMPTON", connected_state: "ON", connected_status: "I", connection_type: "officer", sample_values: "BALJEET SINGH", chameleon_signal: "Shared corporate officer" }),
		netRow({ connected_dot: "9857791", connected_name: "AMRITSAR TRANS INC", connected_city: "MANTECA", connected_state: "CA", connected_status: "I", connected_add_date: "20260518 0000", connection_type: "phone", sample_values: "2092688505" }),
		netRow({ connected_dot: "9857791", connected_name: "AMRITSAR TRANS INC", connection_type: "email", sample_values: "amritsartrans@gmail.com" }),
		netRow({ connected_dot: "9857791", connected_name: "AMRITSAR TRANS INC", connection_type: "officer", sample_values: "BALJEET SINGH" }),
	];
	const out = text(renderCarrierNetwork(rows, { dot: "3369665" }));
	assert.match(out, /^3 linked carriers in this result/);
	assert.doesNotMatch(out, /Shared corporate officer/i);
	assert.match(out, /1 carrier matches on an officer name and nothing else/);
	// Phone + email + name outranks five shared VINs with a 3,200-truck fleet? No: VINs weigh 8, phone+email+name 9.
	assert.match(out, /1\. AMRITSAR TRANS INC \(DOT 9857791, Manteca CA, inactive USDOT, 10 power units, registered 2026-05-18\)\n {5}same phone \(2092688505\); same email or email domain \(amritsartrans@gmail\.com\); same officer name on file \(BALJEET SINGH\)\n/);
	assert.match(out, /2\. KNIGHT TRANSPORTATION INC .*3,200 power units, registered 1990-11-21\)\n {5}5 shared VINs \(1GRAP0620FT601429, 3H3V532C1KR270070, 3H3V532C7FT125088, …\)/);
	assert.match(out, /3\. GOSAL BROTHERS TRANSPORT INC .*\n {5}same officer name on file \(BALJEET SINGH\): a name match only, which by itself is not a link/);
});

test("carrier_network cuts a large fleet to the strongest 25 and counts the rest", () => {
	const rows = Array.from({ length: 1000 }, (_, i) => netRow({ connected_dot: String(1000 + i), connected_name: `CARRIER ${i}`, connection_count: 1000 - i }));
	const lines = renderCarrierNetwork(rows, { dot: "53467", totals: { unique_connected_carriers: 1845, total_vin_connections: 5249 } });
	const out = text(lines);
	assert.ok(out.length < 8000, `output is ${out.length} characters`);
	assert.match(out, /1,000 linked carriers in this result/);
	assert.match(out, /stopped at the 1,000-link limit.*full count is 1,845 carriers.*5,249 shared VINs/);
	assert.match(out, /ordinary for a large fleet/);
	assert.match(out, /Strongest 25 of 1,000:/);
	assert.match(out, /Not listed: 975 more carriers with weaker links \(975 by a shared truck or trailer \(VIN\)\)/);
	assert.equal(lines.filter((l) => /^\d+\. /.test(l)).length, 25);
});

test("carrier_network with no rows says so", () => {
	assert.match(text(renderCarrierNetwork([], { dot: "1" })), /No linked carriers on file/);
});

// --- officer_network ---------------------------------------------------------------------------------------

const pair = (a: number, b: number, over: Record<string, unknown> = {}) => ({
	dot_number: String(a),
	carrier_name: `CARRIER ${a}`,
	carrier_city: "FRESNO",
	carrier_state: "CA",
	carrier_status: "A",
	power_units: 3,
	connected_to_dot: String(b),
	connected_to_name: `CARRIER ${b}`,
	officer_searched: "BALJEET SINGH",
	shared_officers: 1,
	shared_vins: 0,
	shared_phones: 0,
	shared_addresses: 0,
	shared_emails: 0,
	shared_eldt: 0,
	total_shared: 1,
	confirmation_level: "PROBABLE",
	...over,
});

test("officer_network separates pairs with a second identifier from name-only matches", () => {
	const rows: Record<string, unknown>[] = [];
	for (let a = 1; a <= 40; a++) for (let b = 1; b <= 40; b++) if (a !== b && rows.length < 998) rows.push(pair(a, b));
	rows.push(pair(3883470, 4520415, { carrier_name: "ZORK INC", carrier_city: "GROVE CITY", carrier_state: "OH", connected_to_name: "ZORK INC", shared_phones: 1, shared_emails: 1, shared_addresses: 1, confirmation_level: "HIGH CONFIDENCE" }));
	rows.push(pair(4520415, 3883470, { carrier_name: "ZORK INC", carrier_city: "GROVE CITY", carrier_state: "OH", connected_to_name: "ZORK INC", shared_phones: 1, shared_emails: 1, shared_addresses: 1, confirmation_level: "HIGH CONFIDENCE" }));
	const out = text(renderOfficerNetwork(rows, { name: "BALJEET SINGH" }));
	assert.ok(out.length < 6000, `output is ${out.length} characters`);
	assert.match(out, /^At least \d+ carriers list an officer named BALJEET SINGH\. \(The result stopped at the 1,000-row limit\.\)/);
	assert.match(out, /2 of them also share something else .* \d+ match on the name only\./);
	assert.match(out, /A shared name by itself is not a link/);
	assert.match(out, /1\. ZORK INC \(DOT (3883470|4520415), Grove City OH, active USDOT, 3 power units\)\n {5}and ZORK INC \(DOT (3883470|4520415), .*\): same phone, same email, same address/);
	assert.match(out, /Name match only, first 25 of \d+ \(alphabetical\):/);
	assert.doesNotMatch(out, /PROBABLE|HIGH CONFIDENCE|Shared corporate officer/);
});

test("officer_network with no pairs explains the single-carrier gap", () => {
	assert.match(text(renderOfficerNetwork([], { name: "A B" })), /No two carriers on file list this officer name\.\n.*run network_search/);
});

// --- network_search ----------------------------------------------------------------------------------------

test("network_search shows hops and close address matches in plain words", () => {
	const base = { legal_name: "AMRITSAR TRANS INC", dba_name: null, officer1: "Baljeet Singh", officer2: "BALJEET SINGH", phone: "2092688505", email: "amritsartrans@gmail.com", city: "MANTECA", state: "CA", status: "I", power_units: "5" };
	const out = text(
		renderNetworkSearch([
			{ ...base, dot_number: "3369665", street: "1559 UNITED STEET", zip: "95337", add_date: "2019-12-13", match_pass: 1, match_type: "ADDRESS_NEAR", match_value: "1559 UNITED STEET" },
			{ ...base, dot_number: "9857791", street: "1559 UNITED ST", zip: "95337-8047", add_date: "2026-05-18", match_pass: 1, match_type: "ADDRESS", match_value: "1559 UNITED ST MANTECA CA" },
			{ ...base, dot_number: "777", legal_name: "OTHER INC", street: "9 A ST", zip: "1", add_date: "2020-01-01", match_pass: 2, match_type: "PHONE", match_value: "2092688505" },
		]),
	);
	assert.match(out, /^3 carriers found\./);
	assert.doesNotMatch(out, /Match Pass/);
	assert.match(out, /Hop 1: matched the search value itself\n- AMRITSAR TRANS INC \(DOT 9857791, Manteca CA, inactive USDOT, 5 power units, registered 2026-05-18\)\n {4}Matched on: address 1559 UNITED ST MANTECA CA\n {4}Officers: BALJEET SINGH · Phone: 2092688505/);
	assert.match(out, /Matched on: address, close match \(on file as 1559 UNITED STEET\)/);
	assert.match(out, /Hop 2: reached through an identifier of a carrier in hop 1\n- OTHER INC/);
	assert.match(out, /Close address match: the same house number and street name in the same city/);
});

test("network_search with no rows gives the address format", () => {
	assert.match(text(renderNetworkSearch([])), /No carriers found.*\n.*street, city and state/);
});

// --- carrier_vin_detail ------------------------------------------------------------------------------------

test("carrier_vin_detail lists vehicles most-inspected first with ordered dates", () => {
	const out = text(
		renderVinDetail(
			[
				{ vin: "AAA", plate: "P1", plate_state: "CA", unit_type: "TRUCK TRACTOR", unit_make: "FRHT", total_inspections: 1, first_seen: "2024-08-16", last_seen: "2024-08-16", states: "CA", dot_numbers: "3369665" },
				{ vin: "BBB", plate: "P2", plate_state: "CA", unit_type: "SEMI-TRAILER", unit_make: "UTIL", total_inspections: 4, first_seen: "2024-08-16", last_seen: "2026-03-01", states: "CA,NV", dot_numbers: "3369665,9857791" },
			],
			{ dot: "3369665" },
		),
	);
	assert.match(out, /^2 vehicles \(trucks and trailers\)/);
	assert.match(out, /- VIN BBB · plate P2 CA · SEMI-TRAILER, UTIL · 4 inspections · first seen 2024-08-16, last seen 2026-03-01 · inspected in CA,NV · also inspected under DOT 9857791\n- VIN AAA · plate P1 CA · TRUCK TRACTOR, FRHT · 1 inspection · seen 2024-08-16 · inspected in CA$/);
});

// --- sanctions_screen --------------------------------------------------------------------------------------

test("a clear sanctions screen has no N/A lines", () => {
	const out = text(renderSanctions({ dot: "3369665", clear: true, matches: [], base_screen: { sam: null, ofac: null, clear: true, debarred: null, name_matches: 0 }, match_count: 0, screened_at: "2026-12-19T12:10:05.456906+00:00", lists_checked: 25 }));
	assert.equal(out, "Result: no match on the 25 lists checked.\nScreened: 2026-12-19");
});

test("a sanctions match is shown with what a match means", () => {
	const out = text(renderSanctions({ clear: false, matches: [{ list: "OFAC SDN", name: "X CO" }], base_screen: { ofac: true, sam: false, debarred: null, name_matches: 2 }, lists_checked: 25 }));
	assert.match(out, /Result: 1 possible match across the 25 lists checked\./);
	assert.match(out, /Confirm it against the list entry/);
	assert.match(out, /List: OFAC SDN/);
	assert.match(out, /OFAC SDN: match · SAM exclusions: no match/);
	assert.match(out, /Name-only resemblances not yet reviewed: 2/);
	assert.doesNotMatch(out, /N\/A/);
});

// --- carrier_event_timeline --------------------------------------------------------------------------------

test("the timeline counts every record and lists events with outcomes", () => {
	const out = text(
		renderTimeline({
			dot: "53467",
			known: true,
			legal_name: "WERNER ENTERPRISES INC",
			per_kind_limit: 25,
			counts: [
				{ kind: "crash", total: 17824, shown: 25, first: "1989-01-03", last: "2026-12-09" },
				{ kind: "registration", total: 1, shown: 1, first: "1974-06-01", last: "1974-06-01" },
			],
			events: [
				{ date: "2026-12-09", kind: "crash", what: "Crash reported in Omaha, NE", detail: "1 injured, tow-away" },
				{ date: "2016-03-01", kind: "authority_action", what: "Revocation notice served: Involuntary Revocation — Common (MC083042)", detail: "Outcome: notice withdrawn (Discontinued Revocation, served 03/15/2016). The authority was not revoked on this notice." },
				{ date: "1974-06-01", kind: "registration", what: "USDOT number registered with FMCSA", detail: null },
			],
			notes: ["Crash records show that a crash was reported with this carrier involved. They do not say who was at fault."],
		}),
	);
	assert.match(out, /^Carrier: WERNER ENTERPRISES INC/);
	assert.match(out, /Crashes reported: 17,824, 1989-01-03 to 2026-12-09; newest 25 listed/);
	assert.match(out, /USDOT registration: 1, 1974-06-01\n/);
	assert.match(out, /2026-12-09 {2}Crash reported in Omaha, NE\. 1 injured, tow-away/);
	assert.match(out, /Outcome: notice withdrawn .*The authority was not revoked on this notice\./);
	assert.match(out, /1974-06-01 {2}USDOT number registered with FMCSA\n/);
	assert.match(out, /Reading this:\n {2}- Crash records show/);
});

test("the timeline handles an unknown DOT and a carrier with nothing on file", () => {
	assert.deepEqual(renderTimeline({ known: false, note: "This DOT number is not in the FMCSA census." }), ["This DOT number is not in the FMCSA census."]);
	assert.match(text(renderTimeline({ known: true, legal_name: "A", counts: [], events: [] })), /No dated events on file/);
});

// --- recent_alerts -----------------------------------------------------------------------------------------

test("alerts render one block per carrier and mark established fleets", () => {
	const out = text(
		renderAlerts({
			window_days: 7,
			type: "all",
			more_available: true,
			shown: 2,
			source: "TEA Feed",
			note: "One row per carrier (its latest matching event). Scores and indicators are leads to check, not findings.",
			alerts: [
				{ date: "2026-12-18", alert: "Insurance cancellation", dot: "53467", name: "WERNER ENTERPRISES INC", state: "NE", docket: "MC141804", what: "BIPD cancelled", feed_score: 80, chameleon_score: 100, indicators: ["ESTABLISHED_FLEET", "VIN_REVOKED"], established_fleet: true, possible_related_carrier: "DOT 317494 E C M TRANSPORT LLC" },
				{ date: "2026-12-17", alert: "New USDOT registration", dot: "9999999", name: "NEW CO", state: "ca", docket: null, what: null, feed_score: 55, chameleon_score: null, indicators: [], established_fleet: false, possible_related_carrier: null },
			],
		}),
	);
	assert.match(out, /2 carriers listed; more matched than are shown/);
	assert.match(out, /1\. 2026-12-18 {2}Insurance cancellation: WERNER ENTERPRISES INC \(DOT 53467, NE, MC141804\)\n {5}BIPD cancelled\n {5}Feed score 80 · Chameleon score 100\n {5}Indicators: ESTABLISHED_FLEET, VIN_REVOKED\n {5}ESTABLISHED FLEET: fleets this size/);
	assert.match(out, /Possible related carrier \(an indicator to check, not a finding\): DOT 317494/);
	assert.match(out, /2\. 2026-12-17 {2}New USDOT registration: NEW CO \(DOT 9999999, CA\)\n {5}Feed score 55$/);
});

test("the watchlist type is gone and an unknown type lists the valid ones", () => {
	assert.ok(!(ALERT_TYPES as readonly string[]).includes("watchlist"));
	const out = text(renderAlerts({ error: 'Unknown alert type "watchlist"', types: [...ALERT_TYPES] }));
	assert.equal(out, `Unknown alert type "watchlist". Types: ${ALERT_TYPES.join(", ")}.`);
	assert.match(text(renderAlerts({ source: "TEA Feed", alerts: [] })), /No alerts in this window\./);
});

// --- generic labels ----------------------------------------------------------------------------------------

test("internal column names do not reach the output", () => {
	assert.equal(prettyKey("composite_v2_2"), "Composite Risk Score (0-100)");
	assert.equal(prettyKey("border_flag_v2"), "Near The Border");
	assert.equal(prettyKey("match_pass"), "Hop");
	assert.equal(prettyKey("some_metric_v3"), "Some Metric");
	assert.equal(prettyKey("carrier_count"), "Carrier Count");
	const out = text(renderValue({ composite_risk_zips: [{ zip_code: "79835", composite_v2_2: 83, crash_density_v2: 70 }], phmsa: { match_basis: "usdot_then_legal_name_exact" } }, ""));
	assert.doesNotMatch(out, /V2/);
	assert.match(out, /Composite Risk Score \(0-100\): 83/);
	assert.match(out, /Matched By: USDOT number, then exact legal name/);
});

test("alerts list the top 15 by default and say how many more came back", async () => {
	const alerts = Array.from({ length: 50 }, (_, i) => ({ date: "2026-12-18", alert: "Crash reported", dot: String(1000 + i), name: `CARRIER ${i + 1}`, state: "TX", feed_score: 100 - i, indicators: [] }));
	const out = text(renderAlerts({ source: "TEA Feed", more_available: true, alerts }));
	assert.match(out, /Showing the top 15 of 50 carriers returned, highest feed score first\. Ask for a higher limit \(up to 50\) to see more; more matched than the 50 returned/);
	assert.match(out, /\n15\. 2026-12-18 {2}Crash reported: CARRIER 15 /);
	assert.doesNotMatch(out, /\n16\. /);
	const all = text(renderAlerts({ source: "TEA Feed", more_available: false, alerts }, { top: 50 }));
	assert.match(all, /50 carriers listed\./);
	assert.match(all, /\n50\. /);
	assert.match(text(renderAlerts({ source: "TEA Feed", alerts }, { top: 3 })), /Showing the top 3 of 50 carriers returned, highest feed score first\. Ask for a higher limit \(up to 50\) to see more\./);
});

test("SEC hits are grouped into one entry per filer", async () => {
	const { groupSecHits, renderCorpMatches } = await import("../src/format.ts");
	const werner = { ciks: ["0000793074"], display_names: ["WERNER ENTERPRISES INC  (WERN)  (CIK 0000793074)"], biz_locations: ["Omaha, NE"], inc_states: ["NE"] };
	const hits = [
		{ ...werner, file_date: "2001-07-20", root_forms: ["8-K"] },
		{ ...werner, file_date: "2001-04-19", root_forms: ["8-K"] },
		{ ...werner, file_date: "2011-02-18", root_forms: ["10-K"] },
		{ ciks: ["0000111111"], display_names: ["OTHER CO (CIK 0000111111)", "JANE DOE (CIK 0000222222)"], file_date: "2020-01-02", form: "4" },
		{},
	];
	const filers = groupSecHits(hits);
	assert.equal(filers.length, 2);
	assert.deepEqual(filers[0], {
		name: "WERNER ENTERPRISES INC (WERN) (CIK 0000793074)",
		cik: "0000793074",
		filings: 3,
		first_filed: "2001-04-19",
		last_filed: "2011-02-18",
		forms: ["10-K", "8-K"],
		location: "Omaha, NE",
		inc_state: "NE",
		filed_with: [],
	});
	assert.deepEqual(filers[1].filed_with, ["JANE DOE (CIK 0000222222)"]);
	assert.equal(groupSecHits(hits, 1).length, 1);

	const base = { jurisdiction: "US (SEC)", status: "SEC filer", formation_date: "", registered_agent: "", principal_address: "", officers: [], retrieved_at: "2026-12-19T00:00:00Z" };
	const out = text(
		renderCorpMatches([
			{ ...base, entity_name: filers[0].name, source_url: "https://www.sec.gov/x", sec: filers[0] },
			{ ...base, entity_name: filers[1].name, source_url: "https://www.sec.gov/y", sec: filers[1] },
			{ entity_name: "ACME TRUCKING LLC", jurisdiction: "Colorado", status: "Good Standing", formation_date: "2015-03-02", registered_agent: "", principal_address: "1 MAIN ST, DENVER, CO", officers: [], source_url: "https://data.colorado.gov/x", retrieved_at: "2026-12-19T00:00:00Z" },
		]),
	);
	assert.match(out, /\[1\] WERNER ENTERPRISES INC \(WERN\) \(CIK 0000793074\)\n {4}SEC filer: 3 filings in this search mention the name, filed 2001-04-19 to 2011-02-18 \(forms: 10-K, 8-K\)\n {4}Business location: Omaha, NE\n {4}Incorporated in: NE\n {4}Source: https:\/\/www\.sec\.gov\/x/);
	assert.match(out, /\[2\] OTHER CO \(CIK 0000111111\)\n {4}SEC filer: 1 filing in this search mentions the name, filed 2020-01-02 \(forms: 4\)\n {4}Other filers named on those filings: JANE DOE/);
	assert.match(out, /\[3\] ACME TRUCKING LLC\n {4}Jurisdiction: Colorado\n {4}Status: Good Standing\n {4}Formation date: 2015-03-02\n {4}Principal address: 1 MAIN ST, DENVER, CO\n {4}Source:/);
	// A filing date is never shown as a formation date, and empty fields are left out.
	assert.doesNotMatch(out, /N\/A|Registered agent|Officers:/);
	assert.equal((out.match(/Formation date/g) ?? []).length, 1);
});
