// Plain-text formatting for tool output. Pure functions (no network, no env), so `npm test` covers them.
//
// What these are for (tool sweep, 2026-12-19): a chatbot reads this text and repeats it, so
//   - long lists are cut to the strongest rows with a count of the rest (some tools returned 450,000 characters);
//   - a shared officer name with nothing else behind it is called a name match, never a link;
//   - a large, long-registered fleet keeps every indicator, with a plain note saying what a high score means there;
//   - no internal column names, version suffixes or error text.

export type Row = Record<string, unknown>;

/** The gateway's row limit: a table-returning function never hands back more than this many rows. */
export const GATEWAY_ROW_LIMIT = 1000;

export function asRows(value: unknown): Row[] {
	if (!Array.isArray(value)) return [];
	return value.filter((x): x is Row => !!x && typeof x === "object" && !Array.isArray(x));
}

function num(value: unknown): number {
	const n = Number(value);
	return Number.isFinite(n) ? n : 0;
}

function str(value: unknown): string {
	return value === null || value === undefined ? "" : String(value).trim();
}

/** 12345 -> "12,345". */
export function count(n: number): string {
	return Math.round(n).toLocaleString("en-US");
}

function plural(n: number, one: string, many?: string): string {
	return `${count(n)} ${n === 1 ? one : (many ?? `${one}s`)}`;
}

/** Format a possibly-missing value for display. */
export function fmt(value: unknown): string {
	if (value === undefined || value === null || value === "") return "N/A";
	if (typeof value === "boolean") return value ? "Yes" : "No";
	return String(value);
}

// Column names that mean nothing to a reader, and what to print instead.
const KEY_LABELS: Record<string, string> = {
	composite_v2_2: "Composite Risk Score (0-100)",
	border_flag_v2: "Near The Border",
	crash_density_v2: "Crash Density Score (0-100)",
	violation_rate_zip: "Violation Rate Score (0-100)",
	match_pass: "Hop",
	match_basis: "Matched By",
	is_rrg: "Risk Retention Group",
	mcs150_stale: "MCS-150 Out Of Date",
	inspections_24mo: "Inspections (24 Months)",
};

// Internal code values, and what to print instead.
const VALUE_LABELS: Record<string, string> = {
	usdot_then_legal_name_exact: "USDOT number, then exact legal name",
};

/** Turn a snake_case / kebab-case key into a readable Title Case label. */
export function prettyKey(key: string): string {
	const known = KEY_LABELS[key.toLowerCase()];
	if (known) return known;
	return key
		.replace(/_v\d+(_\d+)*$/i, "")
		.replace(/[_-]+/g, " ")
		.replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtValue(value: unknown): string {
	if (typeof value === "string" && VALUE_LABELS[value]) return VALUE_LABELS[value];
	return fmt(value);
}

/**
 * Recursively render an arbitrary JSON value into readable, indented lines. The fallback for tools whose
 * result shape varies; the tools with long or easily misread results have their own renderer below.
 */
export function renderValue(value: unknown, indent: string): string[] {
	if (value === undefined || value === null || value === "") {
		return [`${indent}N/A`];
	}
	if (Array.isArray(value)) {
		if (value.length === 0) return [`${indent}(none)`];
		const out: string[] = [];
		value.forEach((item, i) => {
			if (item && typeof item === "object") {
				out.push(`${indent}- [${i + 1}]`);
				out.push(...renderValue(item, `${indent}    `));
			} else {
				out.push(`${indent}- ${fmtValue(item)}`);
			}
		});
		return out;
	}
	if (typeof value === "object") {
		const out: string[] = [];
		for (const [k, v] of Object.entries(value as Row)) {
			if (v && typeof v === "object") {
				out.push(`${indent}${prettyKey(k)}:`);
				out.push(...renderValue(v, `${indent}  `));
			} else {
				out.push(`${indent}${prettyKey(k)}: ${fmtValue(v)}`);
			}
		}
		return out;
	}
	return [`${indent}${fmtValue(value)}`];
}

/** FMCSA census status code as a word. */
function statusWord(code: unknown): string {
	const c = str(code).toUpperCase();
	if (c === "A") return "active USDOT";
	if (c === "I") return "inactive USDOT";
	if (c === "P") return "pending USDOT";
	return c ? `USDOT status ${c}` : "";
}

/** "19901121 0000" or "1990-11-21" -> "1990-11-21"; anything else comes back as it was. */
function isoDate(value: unknown): string {
	const s = str(value);
	const compact = /^(\d{4})(\d{2})(\d{2})(\s|$)/.exec(s);
	if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
	const iso = /^\d{4}-\d{2}-\d{2}/.exec(s);
	return iso ? iso[0] : s;
}

function titleCase(value: unknown): string {
	return str(value)
		.toLowerCase()
		.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** "NAME (DOT 123, City ST, active USDOT, 5 power units, registered 2019-12-13)". */
function carrierLabel(c: {
	name?: unknown;
	dot?: unknown;
	city?: unknown;
	state?: unknown;
	status?: unknown;
	units?: unknown;
	added?: unknown;
}): string {
	const place = [titleCase(c.city), str(c.state).toUpperCase()].filter(Boolean).join(" ");
	const units = str(c.units) === "" ? "" : plural(num(c.units), "power unit");
	const added = isoDate(c.added);
	const parts = [`DOT ${str(c.dot)}`, place, statusWord(c.status), units, added ? `registered ${added}` : ""].filter(Boolean);
	return `${str(c.name) || "(no name on file)"} (${parts.join(", ")})`;
}

// ---------------------------------------------------------------------------
// Chameleon signals
// ---------------------------------------------------------------------------

/** Chameleon score bands, matching the chameleon_master_index view over carrier_signals. */
export function chameleonTier(score: number): string {
	if (score >= 75) return "CRITICAL";
	if (score >= 50) return "HIGH";
	if (score >= 25) return "MEDIUM";
	return "LOW";
}

// What each indicator code means, in the words the carrier profile uses. A code not listed here is shown as lower-case words.
const FLAG_WORDS: Record<string, string> = {
	ESTABLISHED_FLEET: "context, not an indicator: a large fleet registered for many years",
	REINCARNATION: "a truck or plate from a carrier that is no longer active was seen under this one",
	SANCTIONS: "a sanctions-list name match that has not been reviewed",
	PRIOR_REVOKE: "its own MCS-150 declares a prior revoked authority",
	OLD_MC_NEW_DOT: "its MC number is years older than its DOT number",
	NEW_ENTRANT: "registered within the last year",
	FOREIGN: "its address, phone or email domain points outside the US",
	SHARED_FILING_PHONE: "its phone is a shared filing service's number (shown, not scored)",
	SHARED_FILING_EMAIL: "its email is a shared filing service's address (shown, not scored)",
	PHONE_STACK: "its phone number is listed by other carriers",
	ADDRESS_STACK: "other carriers are registered at its address",
	UNDELIVERABLE: "FMCSA marks mail to its address as undeliverable",
	EMAIL_REVOKED: "its email is shared with other carriers, at least one inactive or revoked",
	EMAIL_STACK: "its email is shared with other carriers",
	OFFICER_REVOKED: "an officer name on file also appears on other carriers, at least one inactive or revoked",
	OFFICER_STACK: "an officer name on file also appears on other carriers",
	OFFICER_CHANGED: "it once listed an officer shared with other carriers and now lists someone else",
	VIN_REVOKED: "its trucks were inspected under other carriers in the last 24 months, at least one now inactive",
	VIN_CROSSOVER: "its trucks were inspected under other carriers in the last 24 months",
	VIN_CLONE_TIER1_LEAD: "a VIN on this carrier is on the VIN-clone lead list",
	VIN_CLONE_TIER2_WATCH: "a VIN on this carrier is on the VIN-clone watch list",
	FLEET_INFLATED: "more vehicles were inspected than it declares as power units",
	MILES_OVER_FLEET: "its declared mileage would need more trucks than it declares",
	CRASH_ELSEWHERE: "trucks in its crash reports were inspected under another carrier",
	TRAILER_SHARE: "its trailers were inspected under other carriers; no trucks were shared",
	PAPER_TAGS: "a quarter or more of its inspections found temporary or paper tags",
	GHOST_FLEET: "it shares trucks with other carriers, some no longer active",
	SINGLE_UNIT_LINKS: "single trucks or trailers shared with carriers that are no longer active (ordinary turnover on a large fleet; shown, not scored)",
	COORDINATED_NETWORK: "it shares two or more of officer, phone or email, address and trucks with the same carriers",
	COORDINATED_SHELLS: "within that group, a carrier that ran its trucks is no longer active",
	SAME_SESSION: "it filed on the same day as related carriers",
};

function flagLine(flag: string): string {
	const words = FLAG_WORDS[flag] ?? flag.toLowerCase().replace(/_/g, " ");
	return `${flag}: ${words}`;
}

/** The plain note shown wherever a large, long-registered fleet carries a chameleon score. */
export function establishedFleetNote(declaredUnits?: unknown, legacyNote?: string): string {
	const since = legacyNote ? /since (\d{4})/.exec(legacyNote) : null;
	const size = num(declaredUnits) > 0 ? `${count(num(declaredUnits))} declared power units` : "";
	const facts = [size, since ? `registered since ${since[1]}` : ""].filter(Boolean).join(", ");
	return (
		`ESTABLISHED FLEET${facts ? ` (${facts})` : ""}: fleets this size buy, sell and lease trucks all the time and share staff, ` +
		"phones and addresses with affiliates, so a high score here is expected. It is not a finding that this carrier is a " +
		"chameleon or a reincarnation. Every indicator is still listed so it can be checked against the record."
	);
}

/**
 * Render the v2 signals row (carrier_signals_compute output) as the block every chameleon-facing tool shares:
 * one score, the indicators behind it with their meaning, the identity and equipment facts, and a possibly related
 * carrier if one was matched. Equipment evidence is capped at 40 points server-side, so a carrier cannot reach
 * CRITICAL on shared trucks alone; the line says so when that is the case.
 *
 * Rob's rule (annotate, do not suppress): an established fleet keeps every indicator, with the note above.
 */
export function renderSignals(sig: Row, indent: string, opts: { legacyNote?: string } = {}): string[] {
	if (sig.known === false) return [`${indent}Not in the FMCSA census.`];
	const n = (k: string) => Number(sig[k] ?? 0);
	const b = (k: string) => sig[k] === true;
	const score = n("chameleon_score");
	const flags = Array.isArray(sig.signal_flags) ? (sig.signal_flags as unknown[]).map(String) : [];
	const established = flags.includes("ESTABLISHED_FLEET");
	const identityLinked =
		b("officer_shared_revoked") || b("email_shared_revoked") || n("address_stack") >= 5 ||
		n("phone_stack") >= 3 || b("transfer_flag") || n("same_session_clusters") > 0 || b("officer_changed") ||
		n("links_officer") > 0 || n("links_address") > 0 || n("links_phone") > 0;
	const equipmentOnly = !identityLinked && flags.some((f) => /^(VIN_|REINCARNATION|FLEET_INFLATED|GHOST_FLEET)/.test(f));

	const out: string[] = [];
	out.push(`${indent}Chameleon Score: ${score} (${chameleonTier(score)}${established ? " band; read the established-fleet note before using this number" : ""})`);
	if (established) out.push(`${indent}${establishedFleetNote(sig.fleet_declared, opts.legacyNote)}`);
	if (flags.length) {
		out.push(`${indent}Indicators (reasons to look, not findings):`);
		for (const f of flags) out.push(`${indent}  - ${flagLine(f)}`);
	} else {
		out.push(`${indent}Indicators: none`);
	}
	if (equipmentOnly) {
		out.push(`${indent}Basis: equipment only (shared trucks/plates); no officer, address, phone or email link to another carrier. Equipment evidence is capped at 40 points.`);
	}
	out.push(`${indent}Officer Name Also On: ${fmt(sig.officer_shared)} carrier(s)${b("officer_shared_revoked") ? " (one inactive/revoked)" : ""}`);
	out.push(`${indent}Email Shared With: ${fmt(sig.email_stack)} carrier(s)${b("email_shared_revoked") ? " (one inactive/revoked)" : ""}`);
	out.push(`${indent}Carriers At Its Address: ${fmt(sig.address_stack)} · Carriers On Its Phone: ${fmt(sig.phone_stack)}`);
	// Stored links are census snapshots taken when the link was built; they can outlive the current record.
	if (sig.links_officer !== undefined) {
		out.push(`${indent}Stored Links (network table): officer ${n("links_officer")} · address ${n("links_address")} · phone ${n("links_phone")}${b("officer_changed") ? " (the officer on file changed: it once listed an officer shared with other carriers)" : ""}`);
	}
	out.push(`${indent}VIN Crossover (24m, power units): ${n("vin_crossover_24m")} carrier(s)${b("vin_crossover_revoked") ? ", at least one inactive" : ""}${sig.vin_trailer_dots_24m !== undefined ? ` · Trailer/chassis sharing: ${n("vin_trailer_dots_24m")} carrier(s), not scored` : ""} · VIN Clone List: ${fmt(sig.vin_clone_tier)}`);
	out.push(`${indent}Equipment From Inactive Carriers Seen Here: ${n("reincarnation_alerts")}${sig.reincarnation_from_dot ? ` (latest from DOT ${fmt(sig.reincarnation_from_dot)})` : ""}`);
	out.push(`${indent}Fleet: ${fmt(sig.fleet_vins)} power-unit VINs in 24m vs ${fmt(sig.fleet_declared)} declared (ratio ${fmt(sig.fleet_ratio)})${b("fleet_inflated") ? " (more seen than declared)" : ""}`);
	if (sig.inspections_24m !== undefined) {
		out.push(`${indent}Temp / Applied-For Tags: ${n("temp_tag_insp_24m")} of ${n("inspections_24m")} inspections in 24m${b("paper_tags") ? " (interstate, on paper tags past new-entrant age)" : ""}`);
	}
	out.push(`${indent}Prior Revocation: ${fmt(sig.prior_revocation)} · Sanctions: ${fmt(sig.sanctions_hit)}${sig.sanctions_sources ? ` (${fmt(sig.sanctions_sources)})` : ""}`);
	out.push(`${indent}Insurance Cancel Notices (30d): ${n("insurance_cancel_30d")} · Revocation Notices (90d): ${n("revoke_notice_90d")}`);
	out.push(`${indent}TEA Vetting Score: ${fmt(sig.tea_score)} (${fmt(sig.tea_tier)})`);
	if (sig.successor_summary) {
		if (established) {
			out.push(`${indent}Possible Related Carrier (matched on a shared officer name or shared equipment; for a fleet this size that is not a sign of a successor): ${fmt(sig.successor_summary)}`);
		} else {
			const strong = String(sig.successor_strength).toUpperCase() === "STRONG";
			out.push(`${indent}${strong ? "Likely" : "Possible"} Successor (an indicator to check, not a finding): ${fmt(sig.successor_summary)}`);
		}
	}
	return out;
}

// ---------------------------------------------------------------------------
// carrier_vetting_scorecard — safety counts
// ---------------------------------------------------------------------------

/**
 * The Safety block. `last_24_months` comes from carrier_report_summary (counted in the database, the same summary
 * the site's reports read); the totals beside it are every record on file. Fetched rows are never counted here:
 * a fetch stops at 1,000 rows, which is how large fleets came to show "Total Inspections: 1000".
 */
export function renderSafety(safety: Row): string[] {
	const out: string[] = [];
	const c = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? "unavailable" : count(Number(v)));
	const recent = safety.last_24_months;
	if (recent && typeof recent === "object") {
		const r = recent as Row;
		out.push(`Safety, last 24 months${r.window_start ? ` (since ${str(r.window_start)})` : ""}:`);
		out.push(`  Inspections: ${c(r.inspections)} (${c(r.inspections_with_oos)} with an out-of-service violation, ${c(r.clean_inspections)} with no violation)`);
		out.push(`  Violations: ${c(r.violations)} (${c(r.oos_violations)} out-of-service)`);
		out.push(`  Crashes: ${c(r.crashes)} (${c(r.fatal_crashes)} fatal, ${c(r.injury_crashes)} injury, ${c(r.tow_crashes)} tow-away)`);
	} else if (recent === null) {
		out.push("Safety, last 24 months: unavailable right now (the summary did not answer in time; run the tool again).");
	}
	// Before carrier_lookup counted in the database, a fetch that stopped at the row limit was printed as the total.
	const capped = (v: unknown) => (recent === undefined && Number(v) === GATEWAY_ROW_LIMIT ? " (this is the fetch limit; the real number may be higher)" : "");
	out.push("Safety, all records on file:");
	out.push(`  Inspections: ${c(safety.total_inspections)}${capped(safety.total_inspections)}`);
	out.push(`  Violations: ${c(safety.total_violations)}`);
	out.push(`  Out-of-Service Violations: ${c(safety.total_oos)}`);
	out.push(`  Crashes: ${c(safety.crash_count)}${capped(safety.crash_count)}`);
	out.push(`  Recordable Crash Rate: ${fmt(safety.recordable_crash_rate)}`);
	out.push("  A crash record means a crash was reported with this carrier involved. It does not say who was at fault.");
	return out;
}

// ---------------------------------------------------------------------------
// carrier_network (investigate_carrier rows)
// ---------------------------------------------------------------------------

const NETWORK_TOP = 25;

interface LinkedCarrier {
	dot: string;
	name: string;
	city: string;
	state: string;
	status: string;
	units: unknown;
	added: unknown;
	links: Map<string, { n: number; sample: string; signal: string }>;
}

// How much one kind of link counts when ranking. An officer-name match and a same-day grant are weak by themselves.
function linkWeight(type: string, n: number): number {
	switch (type) {
		case "vin":
			return 3 + Math.min(n, 20);
		case "tag":
			return 2 + Math.min(n, 10);
		case "phone":
		case "email":
			return 4;
		case "address":
			return 3;
		case "officer":
		case "authority_cluster":
			return 1;
		default:
			return 2;
	}
}

function firstFew(sample: string, limit: number): string {
	const parts = sample.split(",").map((s) => s.trim()).filter(Boolean);
	return parts.slice(0, limit).join(", ") + (parts.length > limit ? ", …" : "");
}

function linkWords(type: string, l: { n: number; sample: string; signal: string }, onlyLink: boolean): string {
	switch (type) {
		case "vin":
			return `${plural(l.n, "shared VIN")}${l.sample ? ` (${firstFew(l.sample, 3)})` : ""}`;
		case "tag":
			return `${plural(l.n, "shared plate")}${l.sample ? ` (${firstFew(l.sample, 3)})` : ""}`;
		case "phone":
			return `same phone${l.sample ? ` (${l.sample})` : ""}`;
		case "email":
			return `same email or email domain${l.sample ? ` (${l.sample})` : ""}`;
		case "address":
			return `same address${l.sample ? ` (${l.sample})` : ""}`;
		case "authority_cluster":
			return "registered the same day in the same state";
		case "officer":
			return `same officer name on file${l.sample ? ` (${l.sample})` : ""}${onlyLink ? ": a name match only, which by itself is not a link" : ""}`;
		default:
			return l.signal || type.replace(/_/g, " ");
	}
}

const LINK_KIND_WORDS: Record<string, string> = {
	vin: "a shared truck or trailer (VIN)",
	tag: "a shared plate",
	phone: "the same phone",
	email: "the same email or email domain",
	address: "the same address",
	authority_cluster: "registration on the same day in the same state",
	officer: "the same officer name",
};

/**
 * carrier_network: one line per linked carrier, strongest first, cut to the top 25 with a count of the rest.
 * `totals` is the score_chameleon_risk row, which counts in the database and so is right past the row limit.
 */
export function renderCarrierNetwork(rowsIn: unknown, opts: { dot: string; top?: number; totals?: Row | null }): string[] {
	const rows = asRows(rowsIn);
	const top = opts.top ?? NETWORK_TOP;
	const out: string[] = [];
	if (rows.length === 0) {
		out.push("No linked carriers on file: no other carrier shares a truck, plate, phone, email, address or officer name with this one.");
		return out;
	}

	const carriers = new Map<string, LinkedCarrier>();
	for (const r of rows) {
		const dot = str(r.connected_dot);
		if (!dot) continue;
		let c = carriers.get(dot);
		if (!c) {
			c = {
				dot,
				name: str(r.connected_name),
				city: str(r.connected_city),
				state: str(r.connected_state),
				status: str(r.connected_status),
				units: r.connected_power_units,
				added: r.connected_add_date,
				links: new Map(),
			};
			carriers.set(dot, c);
		}
		const type = str(r.connection_type).toLowerCase() || "other";
		const prev = c.links.get(type);
		const n = Math.max(num(r.connection_count), 1);
		if (prev) prev.n += n;
		else c.links.set(type, { n, sample: str(r.sample_values), signal: str(r.chameleon_signal) });
	}

	const strength = (c: LinkedCarrier) => [...c.links].reduce((sum, [t, l]) => sum + linkWeight(t, l.n), 0);
	const linkTotal = (c: LinkedCarrier) => [...c.links.values()].reduce((sum, l) => sum + l.n, 0);
	const ranked = [...carriers.values()].sort(
		(a, b) => strength(b) - strength(a) || linkTotal(b) - linkTotal(a) || a.name.localeCompare(b.name),
	);
	const nameOnly = (c: LinkedCarrier) => c.links.size === 1 && c.links.has("officer");

	const byKind = new Map<string, number>();
	for (const c of ranked) for (const t of c.links.keys()) byKind.set(t, (byKind.get(t) ?? 0) + 1);
	const kindLine = [...byKind]
		.sort((a, b) => b[1] - a[1])
		.map(([t, n]) => `${count(n)} by ${LINK_KIND_WORDS[t] ?? t.replace(/_/g, " ")}`)
		.join("; ");

	const capped = rows.length >= GATEWAY_ROW_LIMIT;
	out.push(`${plural(ranked.length, "linked carrier")} in this result (${kindLine}). A carrier can be linked more than one way.`);
	if (capped) {
		const t = opts.totals;
		const full = t && num(t.unique_connected_carriers) > 0
			? ` The full count is ${count(num(t.unique_connected_carriers))} carriers sharing at least one truck or trailer (${count(num(t.total_vin_connections))} shared VINs).`
			: "";
		out.push(`This result stopped at the ${count(GATEWAY_ROW_LIMIT)}-link limit, so there are more links than it holds.${full}`);
	}
	if ((byKind.get("vin") ?? 0) >= 50) {
		out.push("Sharing trucks with this many carriers is ordinary for a large fleet (trucks are bought, sold, leased and run by owner-operators). Treat each as an indicator to check, not a finding.");
	}
	const nameOnlyCount = ranked.filter(nameOnly).length;
	if (nameOnlyCount > 0) {
		out.push(`${plural(nameOnlyCount, "carrier")} ${nameOnlyCount === 1 ? "matches" : "match"} on an officer name and nothing else. A shared name by itself is not a link: common names belong to many unrelated people.`);
	}
	out.push("");
	out.push(ranked.length > top ? `Strongest ${top} of ${count(ranked.length)}:` : "Linked carriers, strongest first:");
	ranked.slice(0, top).forEach((c, i) => {
		const only = c.links.size === 1;
		const links = [...c.links]
			.sort((a, b) => linkWeight(b[0], b[1].n) - linkWeight(a[0], a[1].n))
			.map(([t, l]) => linkWords(t, l, only))
			.join("; ");
		out.push(`${i + 1}. ${carrierLabel(c)}`);
		out.push(`     ${links}`);
	});
	const rest = ranked.slice(top);
	if (rest.length) {
		const restKinds = new Map<string, number>();
		for (const c of rest) {
			const best = [...c.links].sort((a, b) => linkWeight(b[0], b[1].n) - linkWeight(a[0], a[1].n))[0][0];
			restKinds.set(best, (restKinds.get(best) ?? 0) + 1);
		}
		const restLine = [...restKinds]
			.sort((a, b) => b[1] - a[1])
			.map(([t, n]) => `${count(n)} by ${LINK_KIND_WORDS[t] ?? t.replace(/_/g, " ")}`)
			.join("; ");
		out.push("");
		out.push(`Not listed: ${plural(rest.length, "more carrier")} with weaker links (${restLine}). For the trucks behind a link run vin_network; for one identifier run network_search.`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// officer_network (investigate_officer rows: one row per pair of carriers holding the name)
// ---------------------------------------------------------------------------

function pairEvidence(r: Row): { score: number; words: string } {
	const vins = num(r.shared_vins);
	const phones = num(r.shared_phones);
	const emails = num(r.shared_emails);
	const addresses = num(r.shared_addresses);
	const eldt = num(r.shared_eldt);
	const words = [
		vins > 0 ? plural(vins, "shared VIN") : "",
		phones > 0 ? "same phone" : "",
		emails > 0 ? "same email" : "",
		addresses > 0 ? "same address" : "",
		eldt > 0 ? "shared driver-training (ELDT) record" : "",
	].filter(Boolean);
	return { score: Math.min(vins, 10) * 3 + phones * 4 + emails * 4 + addresses * 3 + eldt * 2, words: words.join(", ") };
}

/**
 * officer_network: how many carriers list the name, which of them share something besides the name, and the
 * rest as a short name-only list. The database calls a name-only pair "PROBABLE"; that label is not shown.
 */
export function renderOfficerNetwork(rowsIn: unknown, opts: { name: string; top?: number }): string[] {
	const rows = asRows(rowsIn);
	const top = opts.top ?? NETWORK_TOP;
	const out: string[] = [];
	if (rows.length === 0) {
		out.push("No two carriers on file list this officer name.");
		out.push("This tool pairs carriers that share an officer name, so a name held by a single carrier does not show here: run network_search with the name to find that carrier.");
		return out;
	}

	interface Holder { dot: string; name: string; city: string; state: string; status: string; units: unknown }
	const holders = new Map<string, Holder>();
	const pairs = new Map<string, { a: string; b: string; score: number; words: string }>();
	for (const r of rows) {
		const a = str(r.dot_number);
		const b = str(r.connected_to_dot);
		if (a) {
			holders.set(a, { dot: a, name: str(r.carrier_name), city: str(r.carrier_city), state: str(r.carrier_state), status: str(r.carrier_status), units: r.power_units });
		}
		if (b && !holders.has(b)) holders.set(b, { dot: b, name: str(r.connected_to_name), city: "", state: "", status: "", units: "" });
		if (!a || !b) continue;
		const ev = pairEvidence(r);
		if (ev.score <= 0) continue;
		const key = a < b ? `${a}|${b}` : `${b}|${a}`;
		const prev = pairs.get(key);
		if (!prev || ev.score > prev.score) pairs.set(key, { a, b, score: ev.score, words: ev.words });
	}

	const backed = new Set<string>();
	for (const p of pairs.values()) {
		backed.add(p.a);
		backed.add(p.b);
	}
	const nameOnly = [...holders.values()].filter((h) => !backed.has(h.dot)).sort((a, b) => a.name.localeCompare(b.name));
	const capped = rows.length >= GATEWAY_ROW_LIMIT;

	out.push(`${capped ? "At least " : ""}${plural(holders.size, "carrier")} ${holders.size === 1 ? "lists" : "list"} an officer named ${opts.name}.${capped ? ` (The result stopped at the ${count(GATEWAY_ROW_LIMIT)}-row limit.)` : ""}`);
	out.push(`${count(backed.size)} of them also share something else with another carrier on the list (a phone, email, address, truck or driver-training record). ${count(nameOnly.length)} match on the name only.`);
	out.push("A shared name by itself is not a link: common names belong to many unrelated people. Only the pairs below have a second identifier behind them.");
	out.push("");

	const rankedPairs = [...pairs.values()].sort((a, b) => b.score - a.score);
	if (rankedPairs.length === 0) {
		out.push("Pairs with a second shared identifier: none.");
	} else {
		out.push(rankedPairs.length > top ? `Pairs with a second shared identifier, strongest ${top} of ${count(rankedPairs.length)}:` : "Pairs with a second shared identifier, strongest first:");
		rankedPairs.slice(0, top).forEach((p, i) => {
			const a = holders.get(p.a);
			const b = holders.get(p.b);
			out.push(`${i + 1}. ${a ? carrierLabel(a) : `DOT ${p.a}`}`);
			out.push(`     and ${b ? carrierLabel(b) : `DOT ${p.b}`}: ${p.words}`);
		});
		if (rankedPairs.length > top) out.push(`   … and ${plural(rankedPairs.length - top, "more pair")}.`);
	}

	if (nameOnly.length) {
		out.push("");
		out.push(nameOnly.length > top ? `Name match only, first ${top} of ${count(nameOnly.length)} (alphabetical):` : "Name match only:");
		for (const h of nameOnly.slice(0, top)) out.push(`- ${carrierLabel(h)}`);
		if (nameOnly.length > top) out.push(`… and ${plural(nameOnly.length - top, "more carrier")} on the name only. Add a phone, address or DOT number with network_search to narrow them.`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// network_search (network_builder_search rows)
// ---------------------------------------------------------------------------

const SEARCH_TOP = 60;

function matchWords(type: string, value: string): string {
	const t = type.toUpperCase();
	if (t === "DOT") return `USDOT number ${value}`;
	if (t === "PHONE") return `phone ${value}`;
	if (t === "EMAIL") return `email ${value}`;
	if (t === "ADDRESS") return `address ${value}`;
	if (t === "ADDRESS_NEAR") return `address, close match (on file as ${value})`;
	if (t.includes("OFFICER")) return `officer name ${value} (a name match only)`;
	if (t === "NAME" || t === "LEGAL_NAME" || t === "DBA") return `company name ${value}`;
	if (t === "VIN") return `truck or trailer VIN ${value}`;
	return `${t.toLowerCase().replace(/_/g, " ")} ${value}`.trim();
}

/** network_search: carriers grouped by hop, with what each matched on in plain words. */
export function renderNetworkSearch(rowsIn: unknown, opts: { top?: number } = {}): string[] {
	const rows = asRows(rowsIn);
	const top = opts.top ?? SEARCH_TOP;
	const out: string[] = [];
	if (rows.length === 0) {
		out.push("No carriers found for this search value.");
		out.push("An address works best as street, city and state (for example \"1559 UNITED ST MANTECA CA\"); a phone as 10 digits.");
		return out;
	}
	// By hop, and within a hop exact matches before close ones (the database's order is kept otherwise).
	const isNear = (r: Row) => (str(r.match_type).toUpperCase() === "ADDRESS_NEAR" ? 1 : 0);
	const sorted = [...rows].sort((a, b) => num(a.match_pass) - num(b.match_pass) || isNear(a) - isNear(b));
	out.push(`${plural(rows.length, "carrier")} found${rows.length >= GATEWAY_ROW_LIMIT ? ` (the result stopped at the ${count(GATEWAY_ROW_LIMIT)}-row limit)` : ""}.`);
	let hop = -1;
	let near = false;
	let officer = false;
	for (const r of sorted.slice(0, top)) {
		const h = num(r.match_pass) || 1;
		if (h !== hop) {
			hop = h;
			out.push("");
			out.push(h === 1 ? "Hop 1: matched the search value itself" : `Hop ${h}: reached through an identifier of a carrier in hop ${h - 1}`);
		}
		const type = str(r.match_type);
		if (type.toUpperCase() === "ADDRESS_NEAR") near = true;
		if (type.toUpperCase().includes("OFFICER")) officer = true;
		const dba = str(r.dba_name);
		out.push(`- ${carrierLabel({ name: str(r.legal_name) + (dba ? ` dba ${dba}` : ""), dot: r.dot_number, city: r.city, state: r.state, status: r.status, units: r.power_units, added: r.add_date })}`);
		out.push(`    Matched on: ${matchWords(type, str(r.match_value))}`);
		const officers = [...new Set([str(r.officer1), str(r.officer2)].filter(Boolean).map((o) => o.toUpperCase()))].join("; ");
		const address = [str(r.street), str(r.city), [str(r.state), str(r.zip)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
		const facts = [officers ? `Officers: ${officers}` : "", str(r.phone) ? `Phone: ${str(r.phone)}` : "", str(r.email) ? `Email: ${str(r.email)}` : "", address ? `Address: ${address}` : ""].filter(Boolean);
		if (facts.length) out.push(`    ${facts.join(" · ")}`);
	}
	if (sorted.length > top) {
		out.push("");
		out.push(`Not listed: ${plural(sorted.length - top, "more carrier")}, all in the later hops. Search with fewer hops (max_depth 1) or a narrower value to see them.`);
	}
	if (near || officer) out.push("");
	if (near) out.push("Close address match: the same house number and street name in the same city, or the same street as a mailing address. FMCSA records often spell one street two ways; check the address before treating two carriers as sharing it.");
	if (officer) out.push("An officer-name match is a name match only. Common names belong to many unrelated people.");
	return out;
}

// ---------------------------------------------------------------------------
// carrier_vin_detail (get_carrier_vin_detail rows)
// ---------------------------------------------------------------------------

const VIN_TOP = 150;

/** carrier_vin_detail: one line per vehicle, most-inspected first. */
export function renderVinDetail(rowsIn: unknown, opts: { dot: string; top?: number }): string[] {
	const rows = asRows(rowsIn);
	const top = opts.top ?? VIN_TOP;
	const out: string[] = [];
	if (rows.length === 0) {
		out.push("No vehicles on file: no roadside inspection of this carrier recorded a VIN.");
		return out;
	}
	const sorted = [...rows].sort((a, b) => num(b.total_inspections) - num(a.total_inspections) || str(b.last_seen).localeCompare(str(a.last_seen)));
	out.push(`${plural(rows.length, "vehicle")} (trucks and trailers) seen at this carrier's roadside inspections${rows.length >= GATEWAY_ROW_LIMIT ? `; the list stopped at the ${count(GATEWAY_ROW_LIMIT)}-row limit, so the fleet seen is larger` : ""}.`);
	out.push("");
	for (const r of sorted.slice(0, top)) {
		const plate = [str(r.plate), str(r.plate_state)].filter(Boolean).join(" ");
		const kind = [str(r.unit_type), str(r.unit_make)].filter(Boolean).join(", ");
		const first = str(r.first_seen);
		const last = str(r.last_seen);
		const seen = first && last ? (first === last ? `seen ${first}` : `first seen ${first}, last seen ${last}`) : "";
		const others = str(r.dot_numbers).split(",").map((d) => d.trim()).filter((d) => d && d !== opts.dot);
		const parts = [
			`VIN ${str(r.vin) || "(none recorded)"}`,
			plate ? `plate ${plate}` : "",
			kind,
			plural(num(r.total_inspections), "inspection"),
			seen,
			str(r.states) ? `inspected in ${str(r.states)}` : "",
			others.length ? `also inspected under DOT ${others.join(", ")}` : "",
		].filter(Boolean);
		out.push(`- ${parts.join(" · ")}`);
	}
	if (sorted.length > top) {
		out.push("");
		out.push(`Not listed: ${plural(sorted.length - top, "more vehicle")}, each with fewer inspections than those above. Run vin_network to see which of them other carriers also ran.`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// sanctions_screen (mcp_sanctions_screen object)
// ---------------------------------------------------------------------------

/** sanctions_screen: the answer first; list checks that returned nothing are left out instead of printed as N/A. */
export function renderSanctions(data: Row): string[] {
	const out: string[] = [];
	const matches = Array.isArray(data.matches) ? (data.matches as unknown[]) : [];
	const lists = str(data.lists_checked);
	const base = data.base_screen && typeof data.base_screen === "object" ? (data.base_screen as Row) : {};
	const pendingNames = num(base.name_matches);

	if (matches.length === 0 && data.clear !== false) {
		out.push(`Result: no match on ${lists ? `the ${lists} lists checked` : "the lists checked"}.`);
	} else if (matches.length === 0) {
		out.push("Result: not clear, but no match detail came back. Check the carrier's profile on theteaintel.com before relying on this.");
	} else {
		out.push(`Result: ${plural(matches.length, "possible match", "possible matches")}${lists ? ` across the ${lists} lists checked` : ""}.`);
		out.push("A match means a name on a list resembles this carrier or its officers. Confirm it against the list entry before treating it as the same party.");
		out.push("");
		out.push(...renderValue(matches, ""));
	}
	const answered: string[] = [];
	if (typeof base.ofac === "boolean") answered.push(`OFAC SDN: ${base.ofac ? "match" : "no match"}`);
	if (typeof base.sam === "boolean") answered.push(`SAM exclusions: ${base.sam ? "match" : "no match"}`);
	if (typeof base.debarred === "boolean") answered.push(`Debarment: ${base.debarred ? "match" : "no match"}`);
	if (answered.length) out.push(answered.join(" · "));
	if (pendingNames > 0) out.push(`Name-only resemblances not yet reviewed: ${count(pendingNames)}. These are not counted as matches.`);
	if (data.screened_at) out.push(`Screened: ${str(data.screened_at).slice(0, 10)}`);

	// Anything this renderer does not know about is still shown, so a new field is never silently dropped.
	const known = new Set(["dot", "clear", "matches", "base_screen", "match_count", "screened_at", "lists_checked"]);
	const extra: Row = {};
	for (const [k, v] of Object.entries(data)) if (!known.has(k)) extra[k] = v;
	if (Object.keys(extra).length) out.push(...renderValue(extra, ""));
	return out;
}

// ---------------------------------------------------------------------------
// carrier_event_timeline (mcp_carrier_timeline object)
// ---------------------------------------------------------------------------

const TIMELINE_KINDS: Record<string, string> = {
	registration: "USDOT registration",
	authority_action: "Authority actions (FMCSA record to May 2026)",
	revocation: "Authority revocations recorded",
	revocation_notice: "Revocation notices (FMCSA registry since May 2026)",
	out_of_service_order: "Federal out-of-service orders",
	insurance: "Insurance filings and endings",
	crash: "Crashes reported",
	out_of_service_inspection: "Roadside inspections with an out-of-service violation",
	registration_change: "FMCSA registration changes",
};

/** carrier_event_timeline: what is on file per kind (all counted), then the newest events of each kind by date. */
export function renderTimeline(data: Row): string[] {
	const out: string[] = [];
	if (data.known === false) {
		out.push(str(data.note) || "This DOT number is not in the FMCSA census.");
		return out;
	}
	if (data.legal_name) out.push(`Carrier: ${str(data.legal_name)}`);
	const counts = asRows(data.counts);
	const events = asRows(data.events);
	if (events.length === 0) {
		out.push("No dated events on file for this carrier.");
		return out;
	}
	const limit = num(data.per_kind_limit) || 25;
	out.push("");
	out.push("On file (every record is counted; the list below holds the newest of each kind):");
	for (const k of counts) {
		const total = num(k.total);
		const shown = num(k.shown);
		const span = k.first && k.last ? (str(k.first) === str(k.last) ? `, ${str(k.first)}` : `, ${str(k.first)} to ${str(k.last)}`) : "";
		out.push(`  ${TIMELINE_KINDS[str(k.kind)] ?? prettyKey(str(k.kind))}: ${count(total)}${span}${total > shown ? `; newest ${shown} listed` : ""}`);
	}
	out.push("");
	out.push(`Events, newest first (up to ${limit} of each kind):`);
	for (const e of events) {
		const detail = str(e.detail);
		out.push(`  ${str(e.date) || "(no date)"}  ${str(e.what)}${detail ? `. ${detail}` : ""}`);
	}
	const notes = Array.isArray(data.notes) ? (data.notes as unknown[]).map(str).filter(Boolean) : [];
	if (notes.length) {
		out.push("");
		out.push("Reading this:");
		for (const n of notes) out.push(`  - ${n}`);
	}
	return out;
}

// ---------------------------------------------------------------------------
// recent_alerts (mcp_recent_alerts object)
// ---------------------------------------------------------------------------

export const ALERT_TYPES = [
	"new_authority",
	"revocation",
	"insurance_cancellation",
	"authority_change",
	"crash",
	"registration_change",
	"reincarnation",
	"ghost_fleet",
] as const;

/** recent_alerts: one block per carrier, from the live TEA Feed. */
export function renderAlerts(data: Row, opts: { top?: number } = {}): string[] {
	const out: string[] = [];
	if (data.error) {
		const types = Array.isArray(data.types) ? (data.types as unknown[]).map(String) : [...ALERT_TYPES];
		out.push(`${str(data.error)}. Types: ${types.join(", ")}.`);
		return out;
	}
	const alerts = asRows(data.alerts);
	if (data.source) out.push(`Source: ${str(data.source)}.`);
	if (data.note) out.push(str(data.note));
	if (alerts.length === 0) {
		out.push("");
		out.push("No alerts in this window.");
		return out;
	}
	const top = Math.max(1, Math.min(Math.trunc(opts.top ?? 15) || 15, 50));
	const shown = alerts.slice(0, top);
	const narrow = data.more_available === true;
	if (shown.length < alerts.length) {
		out.push(
			`Showing the top ${shown.length} of ${alerts.length} carriers returned, highest feed score first. Ask for a higher limit (up to 50) to see more${narrow ? "; more matched than the 50 returned, so narrow the type or the number of days to see the rest" : ""}.`,
		);
	} else {
		out.push(`${plural(alerts.length, "carrier")} listed${narrow ? "; more matched than are shown, so narrow the type or the number of days to see the rest" : ""}.`);
	}
	shown.forEach((a, i) => {
		const place = str(a.state).toUpperCase();
		const who = `${str(a.name) || "(no name on file)"} (DOT ${str(a.dot)}${place ? `, ${place}` : ""}${a.docket ? `, ${str(a.docket)}` : ""})`;
		out.push("");
		out.push(`${i + 1}. ${str(a.date)}  ${str(a.alert)}: ${who}`);
		if (a.what) out.push(`     ${str(a.what)}`);
		const scores = [
			a.feed_score !== null && a.feed_score !== undefined ? `Feed score ${str(a.feed_score)}` : "",
			a.chameleon_score !== null && a.chameleon_score !== undefined ? `Chameleon score ${str(a.chameleon_score)}` : "",
		].filter(Boolean);
		if (scores.length) out.push(`     ${scores.join(" · ")}`);
		const flags = Array.isArray(a.indicators) ? (a.indicators as unknown[]).map(String) : [];
		if (flags.length) out.push(`     Indicators: ${flags.join(", ")}`);
		if (a.established_fleet === true) out.push(`     ${establishedFleetNote()}`);
		if (a.possible_related_carrier) out.push(`     Possible related carrier (an indicator to check, not a finding): ${str(a.possible_related_carrier)}`);
	});
	return out;
}

// ---------------------------------------------------------------------------
// corporate_registry_search
// ---------------------------------------------------------------------------

/** One SEC filer, summed up from the filings a full-text search returned. */
export interface SecFiler {
	name: string;
	cik: string;
	filings: number;
	first_filed: string;
	last_filed: string;
	forms: string[];
	location: string;
	inc_state: string;
	filed_with: string[];
}

const firstOf = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : str(v));
const tidy = (s: string): string => s.split(" ").filter(Boolean).join(" ");

/**
 * SEC full-text search returns one hit per filing, so a company with many filings came back as the same
 * company over and over. This groups the hits by filer (CIK): one entry per filer, with how many of the
 * returned filings are theirs, the date range and the form types. Most filings first.
 */
export function groupSecHits(hits: Row[], max = 10): SecFiler[] {
	const groups = new Map<string, SecFiler & { formSet: Set<string>; withSet: Set<string> }>();
	for (const h of hits) {
		const names = Array.isArray(h.display_names) ? (h.display_names as unknown[]).map((n) => tidy(str(n))).filter(Boolean) : [];
		const cik = firstOf(h.ciks);
		const name = names[0] ?? "";
		const key = cik || name;
		if (!key) continue;
		let g = groups.get(key);
		if (!g) {
			g = { name, cik, filings: 0, first_filed: "", last_filed: "", forms: [], location: "", inc_state: "", filed_with: [], formSet: new Set(), withSet: new Set() };
			groups.set(key, g);
		}
		g.filings += 1;
		const filed = str(h.file_date);
		if (filed) {
			if (!g.first_filed || filed < g.first_filed) g.first_filed = filed;
			if (!g.last_filed || filed > g.last_filed) g.last_filed = filed;
		}
		const form = firstOf(h.root_forms) || str(h.form);
		if (form) g.formSet.add(form);
		if (!g.location) g.location = firstOf(h.biz_locations);
		if (!g.inc_state) g.inc_state = firstOf(h.inc_states);
		for (const other of names.slice(1)) g.withSet.add(other);
	}
	return [...groups.values()]
		.sort((a, b) => b.filings - a.filings || a.name.localeCompare(b.name))
		.slice(0, max)
		.map(({ formSet, withSet, ...g }) => ({ ...g, forms: [...formSet].sort().slice(0, 8), filed_with: [...withSet].sort().slice(0, 5) }));
}

/** A registry match as the Worker holds it. `sec` is set for SEC filers, which have no registry fields. */
export interface CorpMatchLike {
	entity_name: string;
	jurisdiction: string;
	status: string;
	formation_date: string;
	registered_agent: string;
	principal_address: string;
	officers: string[];
	source_url: string;
	retrieved_at: string;
	sec?: SecFiler;
}

/** corporate_registry_search: one block per company. Lines with nothing on file are left out. */
export function renderCorpMatches(matches: CorpMatchLike[], indent = ""): string[] {
	const out: string[] = [];
	matches.forEach((m, i) => {
		out.push(`${indent}[${i + 1}] ${m.entity_name || "(unnamed entity)"}`);
		const line = (label: string, value: string) => {
			if (value) out.push(`${indent}    ${label}: ${value}`);
		};
		if (m.sec) {
			const s = m.sec;
			const range = s.first_filed && s.last_filed && s.first_filed !== s.last_filed ? `, filed ${s.first_filed} to ${s.last_filed}` : s.first_filed ? `, filed ${s.first_filed}` : "";
			const forms = s.forms.length ? ` (forms: ${s.forms.join(", ")})` : "";
			out.push(`${indent}    SEC filer: ${plural(s.filings, "filing")} in this search ${s.filings === 1 ? "mentions" : "mention"} the name${range}${forms}`);
			line("Business location", s.location);
			line("Incorporated in", s.inc_state);
			line("Other filers named on those filings", s.filed_with.join("; "));
		} else {
			line("Jurisdiction", m.jurisdiction);
			line("Status", m.status);
			line("Formation date", m.formation_date);
			line("Registered agent", m.registered_agent);
			line("Principal address", m.principal_address);
			line("Officers", m.officers.join("; "));
		}
		line("Source", m.source_url);
		out.push("");
	});
	return out;
}
