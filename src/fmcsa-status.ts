// ---------------------------------------------------------------------------
// Live FMCSA status rules, kept free of Worker bindings so they can be checked on their own
// (node C:/path/to/check.ts imports this file directly).
//
// QCMobile's carrier record carries three separate things:
//   * allowedToOperate / oosDate  -> out-of-service orders ONLY ("Y" = no OOS order; inactive USDOT numbers read "Y" too)
//   * statusCode                  -> USDOT registration (A active, I inactive)
//   * common/contract/brokerAuthorityStatus -> MC operating authority (A active, I inactive, N never granted)
//
// USDOT answer: out of service if allowedToOperate = "N" or oosDate is set; else INACTIVE if statusCode = "I";
// else active. The MC answer comes from the authority codes. They are two answers and are reported separately.
//
// FMCSA leaves the MC authority active for weeks after it deactivates a USDOT number (DOT 4330544, LEEN TRANS
// LLC, MC1690776: statusCode I, allowedToOperate Y, common A). That carrier is NOT cleared: it can't run
// interstate until the USDOT number is reactivated. notCleared carries the plain line that says so.
//
// Motus (the hub's mirror of FMCSA's post-2026-05-14 registry) is shown on its own line and never changes
// either answer.
// ---------------------------------------------------------------------------

export type AuthCode = "A" | "I" | "N" | null;
export type AuthCodes = { common: AuthCode; contract: AuthCode; broker: AuthCode };
export type AuthorityVerdict = {
	authorized: boolean | null; // true = may haul for hire, false = may not, null = cannot tell
	label: string;
	detail: string;
	disagreement: string | null;
};
export type LiveStatus = {
	usdot: string;
	usdotState: "oos" | "inactive" | "active" | "unknown";
	oos: string;
	oosActive: boolean;
	authority: AuthorityVerdict;
	motus: string;
	// Set when the USDOT number is inactive or out of service while an MC authority still shows active.
	notCleared: string | null;
};

export const AUTH_CODE = (v: unknown): AuthCode => {
	const s = String(v ?? "").trim().toUpperCase();
	return s === "A" || s === "I" || s === "N" ? s : null;
};

// Motor carrier (for-hire hauling) authority from one source. Broker rows alone never decide it: the hub's
// Motus mirror is incomplete for legacy carriers (J.B. Hunt 80806 has only its HHG-broker row there), so a
// source with no common or contract status has no opinion on carrier authority.
export function carrierAuthorityFrom(codes: AuthCodes): "A" | "I" | "N" | null {
	const { common, contract } = codes;
	if (common === null && contract === null) return null;
	if (common === "A" || contract === "A") return "A";
	if (common === "I" || contract === "I") return "I";
	return "N";
}

/**
 * Read one QCMobile carrier record (plus the optional Motus mirror row) into the USDOT answer, the MC answer
 * and, when they conflict in the dangerous direction, the "Not cleared" line.
 */
export function summarizeLiveStatus(
	carrier: Record<string, unknown>,
	motus: Record<string, unknown> | null,
): LiveStatus {
	// --- USDOT number ---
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
				? "INACTIVE: FMCSA lists this USDOT number inactive. It may not operate interstate until reactivated (there is no out-of-service order; FMCSA's allowedToOperate \"Y\" only means that)"
				: usdotState === "unknown"
					? `UNKNOWN: FMCSA ${usdotCode ? `returned status code ${usdotCode}` : "returned no status code"}, so this check can't confirm the USDOT number is active. Verify on SAFER.`
					: "Active; no out-of-service order";
	const usdotBlocked = usdotState !== "active";

	// --- MC operating authority, per source ---
	const qc: AuthCodes = {
		common: AUTH_CODE(carrier.commonAuthorityStatus),
		contract: AUTH_CODE(carrier.contractAuthorityStatus),
		broker: AUTH_CODE(carrier.brokerAuthorityStatus),
	};
	const qcCarrier = carrierAuthorityFrom(qc);
	const mo: AuthCodes | null = motus
		? { common: AUTH_CODE(motus.common), contract: AUTH_CODE(motus.contract), broker: AUTH_CODE(motus.broker) }
		: null;
	const moCarrier = mo ? carrierAuthorityFrom(mo) : null;

	// The verdict comes from QCMobile only. Motus is reported beside it, never merged into it.
	const word = (c: "A" | "I" | "N") => (c === "A" ? "active" : c === "I" ? "inactive" : "none granted");
	const disagreement =
		qcCarrier !== null && moCarrier !== null && qcCarrier !== moCarrier
			? `FMCSA QCMobile says ${word(qcCarrier)}, the Motus registry says ${word(moCarrier)}. Motus records often conflict with the legacy systems since the migration, so the status above follows QCMobile; verify on SAFER before relying on either.`
			: qcCarrier === null && moCarrier !== null
				? `QCMobile has no authority record; the Motus registry says ${word(moCarrier)} (possibly a post-migration record the legacy systems don't show yet). Not used for the status above.`
				: null;
	const brokerOnly = qc.broker === "A" && qcCarrier !== "A";
	const fmtCodes = (c: AuthCodes) => `common ${c.common ?? "-"}, contract ${c.contract ?? "-"}, broker ${c.broker ?? "-"}`;
	const detail = `QCMobile: ${qcCarrier || qc.broker ? fmtCodes(qc) : "no authority record"}`;
	const motusDockets = motus && Array.isArray(motus.dockets) ? (motus.dockets as unknown[]).map(String) : [];
	const motusLine = !mo
		? "Not checked"
		: moCarrier || mo.broker
			? `${fmtCodes(mo)}${motusDockets.length ? ` (${motusDockets.join(", ")})` : ""}`
			: "No record";

	// For-hire (MC) operating authority only; the USDOT line covers registration and OOS orders.
	// `authorized` means "may haul regulated freight for hire across state lines", which needs both answers.
	let authority: AuthorityVerdict;
	if (qcCarrier === "I") {
		authority = {
			authorized: false,
			label: "INACTIVE: revoked or not reinstated. Not authorized for interstate for-hire carriage (the USDOT number may still be active)",
			detail,
			disagreement,
		};
	} else if (qcCarrier === "N" && brokerOnly) {
		authority = { authorized: false, label: "Broker authority only: no motor carrier authority to haul for hire", detail, disagreement };
	} else if (qcCarrier === "N") {
		// Normal for private, exempt and intrastate carriers, so not a red flag by itself.
		authority = { authorized: false, label: "None on file (normal for private, exempt or intrastate carriers)", detail, disagreement };
	} else if (qcCarrier === "A") {
		authority = {
			authorized: usdotState === "unknown" ? null : !usdotBlocked,
			label: usdotState === "unknown"
				? "Shows ACTIVE, but the USDOT status is unknown, so this check can't confirm it can be used (see Not confirmed)"
				: usdotBlocked
				? `Still shows ACTIVE, but the USDOT number is ${usdotState === "oos" ? "under an out-of-service order" : "inactive"}, so the authority can't be used (see Not cleared)`
				: "ACTIVE: authorized for interstate for-hire carriage",
			detail,
			disagreement,
		};
	} else {
		authority = {
			authorized: null,
			label: "Unknown: FMCSA returned no operating authority record for this DOT",
			detail,
			disagreement,
		};
	}

	// USDOT inactive / OOS while an MC authority (carrier or broker) still reads active: say plainly it is not cleared.
	const mcShowsActive = qc.common === "A" || qc.contract === "A" || qc.broker === "A";
	const notCleared = !mcShowsActive
		? null
		: usdotState === "oos"
			? "Not cleared: FMCSA has a federal out-of-service order on this USDOT number while the MC authority still shows active. The carrier can't operate until the order is lifted."
			: usdotState === "inactive"
				? "Not cleared: FMCSA lists the USDOT number inactive while the MC authority still shows active. A carrier can't run interstate on an inactive USDOT number until it is reactivated."
				: usdotState === "unknown"
					? `Not confirmed: FMCSA ${usdotCode ? `returned USDOT status code ${usdotCode}` : "returned no USDOT status"} while the MC authority shows active. Verify the USDOT number on SAFER before treating the carrier as cleared.`
					: null;

	return {
		usdot,
		usdotState,
		oos: oosDate ? `OUT OF SERVICE (since ${oosDate})` : oosActive ? "OUT OF SERVICE" : "Not out of service",
		oosActive,
		authority,
		motus: motusLine,
		notCleared,
	};
}
