"use server";

import { db } from "@/lib/db";
import { requestOtp, verifyOtp } from "@/lib/otp";
import { brandLabel, parseDonation, type DonationInput } from "@/lib/donation";
import { parseRequestInput, type SubmitRequestInput } from "@/lib/request-input";
import { consumeRateLimits } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { clearRequestorEmail, getRequestorEmail, setRequestorEmail } from "@/lib/session";
import { laptopsWithStock, nextRequestId } from "@/lib/stock";
import { sendDonationAdminNotice, sendDonationThanks, sendRequestReceived } from "@/lib/mail";

export type { SubmitRequestInput };

export async function sendCodeAction(email: string, turnstileToken?: string) {
  return requestOtp(email, turnstileToken);
}

export async function verifyCodeAction(email: string, code: string) {
  const result = await verifyOtp(email, code);
  if (result.ok) await setRequestorEmail(email);
  return result;
}

const REQUEST_RATE_WINDOW_MS = 15 * 60 * 1000;
const REQUEST_RATE_MAX = 3;
const REQUEST_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const REQUEST_DAILY_MAX = 5;
const REQUEST_IP_DAILY_MAX = 10;

export async function submitRequestAction(input: SubmitRequestInput) {
  const email = await getRequestorEmail();
  if (!email) return { ok: false as const, error: "Email verification expired. Please verify again." };

  const parsed = parseRequestInput(input);
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const value = parsed.value;

  const ip = await getClientIp();
  const allowed = await consumeRateLimits([
    { bucket: `request:email:${email}`, max: REQUEST_RATE_MAX, windowMs: REQUEST_RATE_WINDOW_MS },
    { bucket: `request:email-day:${email}`, max: REQUEST_DAILY_MAX, windowMs: REQUEST_DAILY_WINDOW_MS },
    { bucket: `request:ip-day:${ip}`, max: REQUEST_IP_DAILY_MAX, windowMs: REQUEST_DAILY_WINDOW_MS },
  ]);
  if (!allowed) {
    return {
      ok: false as const,
      error: "You've sent several requests recently. Please wait and try again later.",
    };
  }

  const stock = await laptopsWithStock();
  for (const item of value.items) {
    const laptop = stock.find((l) => l.id === item.laptopId);
    if (!laptop) return { ok: false as const, error: "Selected laptop no longer exists." };
    if (item.quantity > laptop.available) {
      return { ok: false as const, error: `Only ${laptop.available} unit(s) of ${laptop.model} available.` };
    }
  }

  const countryCode = value.country
    ? (await db.countryCode.findUnique({ where: { country: value.country } }))?.code ?? null
    : null;

  const requestId = await nextRequestId();
  await db.donationRequest.create({
    data: {
      requestId,
      organisationName: value.organisationName,
      uen: value.uen,
      contactPerson: value.contactPerson,
      email,
      country: value.country,
      countryCode,
      phoneNumber: value.phoneNumber,
      laptopUses: value.laptopUses,
      notes: value.notes,
      finalRecipientOrg: value.finalRecipientOrg,
      finalRecipientCountry: value.finalRecipientCountry,
      proposedAllocation: value.proposedAllocation,
      items: {
        create: value.items.map((i) => ({ laptopId: i.laptopId, quantityRequested: i.quantity })),
      },
    },
  });

  const lines = value.items.map((i) => ({
    model: stock.find((l) => l.id === i.laptopId)?.model ?? "Laptop",
    qty: i.quantity,
  }));
  try {
    await sendRequestReceived(email, requestId, value.organisationName, lines);
  } catch (err) {
    console.error("[request] confirmation email failed:", err instanceof Error ? err.message : err);
    return {
      ok: false as const,
      requestId,
      error: "We saved your request, but couldn't send the confirmation email. You don't need to submit it again.",
    };
  }

  return { ok: true as const, requestId };
}

const DONATION_RATE_WINDOW_MS = 15 * 60 * 1000;
const DONATION_RATE_MAX = 3;
const DONATION_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const DONATION_DAILY_MAX = 5;

async function nextDonationId(): Promise<string> {
  const year = new Date().getFullYear();
  const count = await db.laptopDonation.count();
  return `D-${year}-${String(count + 1).padStart(3, "0")}`;
}

export async function useDifferentEmailAction() {
  await clearRequestorEmail();
}

export async function submitDonationAction(input: DonationInput) {
  const email = await getRequestorEmail();
  if (!email) return { ok: false as const, error: "Please verify your email first." };

  const parsed = parseDonation(input);
  if (!parsed.ok) return { ok: false as const, error: parsed.error };

  const ip = await getClientIp();
  const allowed = await consumeRateLimits([
    { bucket: `donation:email:${email}`, max: DONATION_RATE_MAX, windowMs: DONATION_RATE_WINDOW_MS },
    { bucket: `donation:email-day:${email}`, max: DONATION_DAILY_MAX, windowMs: DONATION_DAILY_WINDOW_MS },
    { bucket: `donation:ip:${ip}`, max: 8, windowMs: DONATION_RATE_WINDOW_MS },
  ]);
  if (!allowed) {
    return {
      ok: false as const,
      error: "You've sent several offers recently. Please wait 15 minutes and try again.",
    };
  }

  const donationId = await nextDonationId();
  const value = parsed.value;
  await db.laptopDonation.create({
    data: {
      donationId,
      name: value.name,
      email,
      phone: value.phone,
      quantity: value.quantity,
      brand: value.brand,
      brandOther: value.brandOther,
      model: value.model,
      approximateAge: value.approximateAge,
      condition: value.condition,
      chargerIncluded: value.chargerIncluded,
      dataWiped: value.dataWiped,
      handover: value.handover,
      location: value.location,
      notes: value.notes,
    },
  });

  const notice = {
    donationId,
    name: value.name,
    email,
    phone: value.phone,
    quantity: value.quantity,
    brand: brandLabel(value.brand, value.brandOther),
    model: value.model,
    approximateAge: value.approximateAge,
    condition: value.condition,
    chargerIncluded: value.chargerIncluded,
    dataWiped: value.dataWiped,
    handover: value.handover,
    location: value.location,
    notes: value.notes,
  };

  // Saved first, same as a laptop request. A mail failure is reported and logged,
  // and does not remove the offer. SMTP detail stays in the server log.
  let donorEmailFailed = false;
  try {
    await sendDonationThanks(email, notice);
  } catch (err) {
    donorEmailFailed = true;
    console.error("[donation] donor email failed:", err instanceof Error ? err.message : err);
  }
  try {
    await sendDonationAdminNotice(notice);
  } catch (err) {
    console.error("[donation] admin email failed:", err instanceof Error ? err.message : err);
  }

  if (donorEmailFailed) {
    return {
      ok: false as const,
      donationId,
      error: "We saved your offer, but couldn't send the confirmation email. You don't need to submit it again.",
    };
  }

  return { ok: true as const, donationId };
}

export async function myRequestsAction() {
  const email = await getRequestorEmail();
  if (!email) return { ok: false as const, requests: [] };
  const requests = await db.donationRequest.findMany({
    where: { email },
    include: { items: { include: { laptop: true } } },
    orderBy: { submittedAt: "desc" },
  });
  return {
    ok: true as const,
    email,
    requests: requests.map((r) => ({
      requestId: r.requestId,
      organisationName: r.organisationName,
      submittedAt: r.submittedAt.toISOString(),
      decision: r.decision,
      decisionNote: r.decisionNote,
      fulfilmentStatus: r.fulfilmentStatus,
      finalRecipientOrg: r.finalRecipientOrg,
      items: r.items.map((i) => ({
        model: i.laptop.model,
        requested: i.quantityRequested,
        approved: i.quantityApproved,
      })),
    })),
  };
}
