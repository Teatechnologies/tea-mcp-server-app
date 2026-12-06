// ---------------------------------------------------------------------------
// Live FMCSA status rules, kept free of Worker bindings so they can be checked on their own
// (`npm test` runs test/fmcsa-status.test.ts against this file).
//
// Two sources, two different questions:
//   * QCMobile (FMCSA's legacy systems) still answers the USDOT number itself:
//       allowedToOperate / oosDate -> out-of-service orders ONLY ("Y" = no OOS order; inactive USDOT numbers read "Y" too)
//       statusCode                 -> USDOT registration (A active, I inactive)
//   * FMCSA's Motus registry (the hub mirrors it daily; RPC motus_authority_status) answers MC operating
//     authority. FMCSA's old registration system went read-only on 2026-05-14, so QCMobile's
//     common/contract/brokerAuthorityStatus are a frozen copy: suspensions, revocations, reinstatements and new
//     grants since then exist only in Motus (Rob, 2026-12-06).
//
// The rule, per authority kind (carrier, broker) separately: if Motus has a record of that kind, Motus decides;
// otherwise the legacy QCMobile code is used and labeled as the frozen legacy record. A Motus lookup that fails
// counts as "no Motus answer" (legacy fallback, never an error).
//
// USDOT answer: out of service if allowedToOperate = "N" or oosDate is set; else INACTIVE if statusCode = "I";
// else active. The MC answer comes from the authority codes. They are two answers and are reported separately.
//
// FMCSA leaves the MC authority active for weeks after it deactivates a USDOT number (DOT 4330544, LEEN TRANS
// LLC, MC1690776: statusCode I, allowedToOperate Y, common A). That carrier is NOT cleared: interstate operation
// requires an active USDOT registration. notCleared carries the plain line that says so.
// ---------------------------------------------------------------------------

export type AuthCode = "A" | "I" | "N" | null;
export type AuthCodes = { common: AuthCode; contract: AuthCode; broker: AuthCode };
export type AuthorityVerdict = {
	authorized: boolean | null; // true = may haul for hire, false = may not, null = cannot tell
	label: string;
	detail: string;
};
export type AuthoritySource = "motus" | "fmcsa-legacy" | null;
export type LiveStatus = {
	usdot: string;
	usdotState: "oos" | "inactive" | "active" | "unknown";
	oos: string;
	oosActive: boolean;
	authority: AuthorityVerdict;
	// Who decided carrier (common/contract) and broker authority.
	authoritySource: AuthoritySource;
	brokerAuthoritySource: AuthoritySource;
	// "Source: ..." line: the Motus registry (with its last change) or the legacy record.
	source: string;
	// Set when Motus decided an authority and the frozen legacy record says something different.
	legacy: string | null;
	// Set when the USDOT number is inactive or out of service while an MC authority still shows active.
	notCleared: string | null;
	// The Motus carrier docket (first) when Motus has one; used when QCMobile lists no docket.
	motusDocket: string | null;
};

export type MotusDocket = { docket: string; type: string; status: string; reason: string; since: string };
export type MotusStatus = {
	found: boolean;
	carrier: AuthCode; // null = Motus has no carrier-type docket for this DOT (fall back to legacy)
	broker: AuthCode; // null = no broker-type docket (fall back to legacy)
	forwarder: AuthCode;
	docket: string | null;
	dockets: MotusDocket[];
	lastChange: { docket: string; type: string; status: string; reason: string; date: string } | null;
};

export const LEGACY_LABEL = "FMCSA legacy record, frozen May 14, 2026";

export const AUTH_CODE = (v: unknown): AuthCode => {
	const s = String(v ?? "").trim().toUpperCase();
	return s === "A" || s === "I" || s === "N" ? s : null;
};

const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

/**
 * Read the motus_authority_status RPC result. Anything that isn't the expected object (an error body, null, an
 * older function shape) returns null, which means "no Motus answer": the legacy record is used.
 */
export function parseMotusStatus(raw: unknown): MotusStatus | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	if (typeof r.found !== "boolean") return null;
	const dockets = (Array.isArray(r.dockets) ? r.dockets : [])
		.filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
		.map((d) => ({ docket: str(d.docket), type: str(d.type), status: str(d.status), reason: str(d.reason), since: str(d.since) }));
	const lc = r.lastChange && typeof r.lastChange === "object" ? (r.lastChange as Record<string, unknown>) : null;
	return {
		found: r.found,
		carrier: r.found ? AUTH_CODE(r.carrier) : null,
		broker: r.found ? AUTH_CODE(r.broker) : null,
		forwarder: r.found ? AUTH_CODE(r.forwarder) : null,
		docket: str(r.docket) || null,
		dockets,
		lastChange: lc
			? { docket: str(lc.docket), type: str(lc.type), status: str(lc.status), reason: str(lc.reason), date: str(lc.date) }
			: null,
	};
}

// Motor carrier (for-hire hauling) authority from QCMobile's codes. Broker codes alone never decide it: a record
// with no common or contract status has no opinion on carrier authority.
export function carrierAuthorityFrom(codes: AuthCodes): "A" | "I" | "N" | null {
	const { common, contract } = codes;
	if (common === null && contract === null) return null;
	if (common === "A" || contract === "A") return "A";
	if (common === "I" || contract === "I") return "I";
	return "N";
}

/**
 * The authority decision on its own: per kind, Motus where it has a record of that kind, else the legacy code.
 */
export function decideAuthority(
	legacy: AuthCodes,
	motus: MotusStatus | null,
): {
	carrier: AuthCode;
	broker: AuthCode;
	carrierSource: AuthoritySource;
	brokerSource: AuthoritySource;
	legacyCarrier: AuthCode;
} {
	const legacyCarrier = carrierAuthorityFrom(legacy);
	const motusCarrier = motus?.found ? motus.carrier : null;
	const motusBroker = motus?.found ? motus.broker : null;
	const carrier = motusCarrier ?? legacyCarrier;
	const broker = motusBroker ?? legacy.broker;
	return {
		carrier,
		broker,
		carrierSource: motusCarrier !== null ? "motus" : legacyCarrier !== null ? "fmcsa-legacy" : null,
		brokerSource: motusBroker !== null ? "motus" : legacy.broker !== null ? "fmcsa-legacy" : null,
		legacyCarrier,
	};
}

const word = (c: AuthCode) => (c === "A" ? "active" : c === "I" ? "inactive" : c === "N" ? "none granted" : "no record");
const motusWord = (c: AuthCode) =>
	c === "A" ? "active" : c === "I" ? "inactive" : c === "N" ? "application pending" : "no record";

/**
 * Read one QCMobile carrier record (plus the Motus authority answer, if any) into the USDOT answer, the MC answer,
 * the source line, the legacy line and, when they conflict in the dangerous direction, the "Not cleared" line.
 */
export function summarizeLiveStatus(carrier: Record<string, unknown>, motus: MotusStatus | null): LiveStatus {
	// --- USDOT number (QCMobile) ---
	const oosDate = String(carrier.oosDate ?? carrier.outOfServiceDate ?? "").trim();
	const oosActive = String(carrier.allowedToOperate ?? "").trim().toUpperCase() === "N" || oosDate !== "";
	const usdotCode = String(carrier.statusCode ?? "").trim().toUpperCase();
	// Only statusCode "A" counts as active. Anything else (missing, "P", an unexpected code) is unknown and never reads
	// as cleared (Rob, 2026-12-06).
	const usdotState: LiveStatus["usdotState"] = oosActive
		? "oos"
		: usdotCode === "I"
			? "inactive"
			: usdotCode === "A"
				? "active"
				: "unknown";
	// The USDOT line answers "may this company operate a commercial vehicle at all?". It says nothing about
	// for-hire MC authority: a carrier keeps an active USDOT number after its authority is revoked and may still
	// run as a private, exempt or intrastate carrier.
	const usdot =
		usdotState === "oos"
			? `OUT OF SERVICE: federal out-of-service order${oosDate ? ` since ${oosDate}` : ""} (USDOT number ${usdotCode === "I" ? "inactive" : "active"})`
			: usdotState === "inactive"
				? "INACTIVE: FMCSA lists this USDOT number inactive. It is not cleared for interstate operation until reactivated (there is no out-of-service order; FMCSA's allowedToOperate \"Y\" only means that)"
				: usdotState === "unknown"
					? `UNKNOWN: FMCSA ${usdotCode ? `returned status code ${usdotCode}` : "returned no status code"}, so this check can't confirm the USDOT number is active. Verify on SAFER.`
					: "Active; no out-of-service order";
	const usdotBlocked = usdotState !== "active";

	// --- MC operating authority: Motus per kind where it has a record, else the legacy QCMobile code ---
	const legacyCodes: AuthCodes = {
		common: AUTH_CODE(carrier.commonAuthorityStatus),
		contract: AUTH_CODE(carrier.contractAuthorityStatus),
		broker: AUTH_CODE(carrier.brokerAuthorityStatus),
	};
	const d = decideAuthority(legacyCodes, motus);
	const fromMotus = d.carrierSource === "motus";
	const brokerOnly = d.broker === "A" && d.carrier !== "A";

	const fmtCodes = (c: AuthCodes) => `common ${c.common ?? "-"}, contract ${c.contract ?? "-"}, broker ${c.broker ?? "-"}`;
	const srcName = (s: AuthoritySource) => (s === "motus" ? "Motus" : s === "fmcsa-legacy" ? "legacy" : "none");
	const detail =
		d.carrierSource === "motus" || d.brokerSource === "motus"
			? `carrier ${d.carrier ?? "-"} (${srcName(d.carrierSource)}), broker ${d.broker ?? "-"} (${srcName(d.brokerSource)})${
					motus && motus.forwarder ? `, freight forwarder ${motus.forwarder} (Motus)` : ""
				}`
			: d.carrier !== null || legacyCodes.broker !== null
				? `${fmtCodes(legacyCodes)} (legacy)`
				: "no authority record";

	// For-hire (MC) operating authority only; the USDOT line covers registration and OOS orders.
	// `authorized` means "may haul regulated freight for hire across state lines", which needs both answers.
	let authority: AuthorityVerdict;
	if (d.carrier === "I") {
		authority = {
			authorized: false,
			label: fromMotus
				? "INACTIVE: suspended, revoked or withdrawn in FMCSA's Motus registry. Not authorized for interstate for-hire carriage (the USDOT number may still be active)"
				: "INACTIVE: revoked or not reinstated. Not authorized for interstate for-hire carriage (the USDOT number may still be active)",
			detail,
		};
	} else if (d.carrier === "N" && fromMotus) {
		authority = {
			authorized: false,
			label: "PENDING: FMCSA's Motus registry shows an application that has not been granted yet. Not authorized for for-hire carriage until it is granted",
			detail,
		};
	} else if ((d.carrier === "N" || d.carrier === null) && brokerOnly) {
		authority = { authorized: false, label: "Broker authority only: no motor carrier authority to haul for hire", detail };
	} else if (d.carrier === "N") {
		// Normal for private, exempt and intrastate carriers, so not a red flag by itself.
		authority = { authorized: false, label: "None on file (normal for private, exempt or intrastate carriers)", detail };
	} else if (d.carrier === "A") {
		authority = {
			authorized: usdotState === "unknown" ? null : !usdotBlocked,
			label:
				usdotState === "unknown"
					? "Shows ACTIVE, but the USDOT status is unknown, so this check can't confirm it can be used (see Not confirmed)"
					: usdotBlocked
						? `Shows ACTIVE, but the USDOT number is ${usdotState === "oos" ? "under an out-of-service order" : "inactive"}, so the carrier is not cleared to use it (see Not cleared)`
						: "ACTIVE: authorized for interstate for-hire carriage",
			detail,
		};
	} else {
		authority = {
			authorized: null,
			label: "Unknown: FMCSA returned no operating authority record for this DOT",
			detail,
		};
	}

	// --- Source line ---
	let source: string;
	if (d.carrierSource === "motus" || d.brokerSource === "motus") {
		const lc = motus?.lastChange;
		const docket = motus?.docket ? ` (${motus.docket})` : "";
		const change = lc && (lc.reason || lc.status)
			? `; last change: ${lc.reason || lc.status}${lc.date ? `, ${lc.date}` : ""}${lc.docket && lc.docket !== motus?.docket ? ` on ${lc.docket}` : ""}`
			: "";
		const partial =
			d.carrierSource !== "motus" && d.carrierSource !== null
				? `. Carrier authority: ${LEGACY_LABEL} (Motus has no carrier docket for this DOT)`
				: d.brokerSource !== "motus" && d.brokerSource !== null
					? `. Broker authority: ${LEGACY_LABEL} (Motus has no broker docket for this DOT)`
					: "";
		source = `FMCSA Motus registry${docket}${change}${partial}`;
	} else if (d.carrierSource === "fmcsa-legacy" || d.brokerSource === "fmcsa-legacy") {
		source = motus
			? `${LEGACY_LABEL} (QCMobile; the Motus registry has no carrier or broker docket for this DOT)`
			: `${LEGACY_LABEL} (QCMobile)`;
	} else {
		source = motus ? "No authority record in FMCSA's Motus registry or the legacy record" : `${LEGACY_LABEL} (QCMobile): no authority record`;
	}

	// --- Legacy line: only when Motus decided a kind and the frozen record says something else ---
	const diffs: string[] = [];
	if (d.carrierSource === "motus" && d.legacyCarrier !== d.carrier) diffs.push(`carrier authority ${word(d.legacyCarrier)}`);
	if (d.brokerSource === "motus" && legacyCodes.broker !== d.broker) diffs.push(`broker authority ${word(legacyCodes.broker)}`);
	const legacy = diffs.length
		? `Legacy FMCSA record (frozen May 14, 2026): ${diffs.join(", ")}. Motus shows ${[
				d.carrierSource === "motus" && d.legacyCarrier !== d.carrier ? `carrier ${motusWord(d.carrier)}` : "",
				d.brokerSource === "motus" && legacyCodes.broker !== d.broker ? `broker ${motusWord(d.broker)}` : "",
			]
				.filter(Boolean)
				.join(", ")} and is the current record; the legacy copy stopped updating at the migration.`
		: null;

	// USDOT inactive / OOS while an MC authority (carrier or broker) still reads active: say plainly it is not cleared.
	const mcShowsActive = d.carrier === "A" || d.broker === "A";
	const notCleared = !mcShowsActive
		? null
		: usdotState === "oos"
			? "Not cleared: FMCSA has a federal out-of-service order on this USDOT number while the MC authority still shows active. The carrier is not cleared to operate until the order is lifted."
			: usdotState === "inactive"
				? "Not cleared: FMCSA lists the USDOT number inactive while the MC authority still shows active. Interstate operation requires an active USDOT registration, so the carrier is not cleared until the number is reactivated."
				: usdotState === "unknown"
					? `Not confirmed: FMCSA ${usdotCode ? `returned USDOT status code ${usdotCode}` : "returned no USDOT status"} while the MC authority shows active. Verify the USDOT number on SAFER before treating the carrier as cleared.`
					: null;

	return {
		usdot,
		usdotState,
		oos: oosDate ? `OUT OF SERVICE (since ${oosDate})` : oosActive ? "OUT OF SERVICE" : "Not out of service",
		oosActive,
		authority,
		authoritySource: d.carrierSource,
		brokerAuthoritySource: d.brokerSource,
		source,
		legacy,
		notCleared,
		motusDocket: motus?.docket ?? null,
	};
}
