import nodemailer from "nodemailer";

const APP_NAME = process.env.EMAIL_FROM_NAME || "Let It Power Life";

function transporter() {
  if (!process.env.SMTP_USER || !process.env.SMTP_APP_PASSWORD) return null;
  const host = process.env.SMTP_HOST || "smtp-relay.brevo.com";
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // 587 uses STARTTLS
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_APP_PASSWORD,
    },
  });
}

// The visible "From" address (a verified sender), which may differ from the SMTP login.
const fromAddress = () => process.env.EMAIL_FROM || process.env.SMTP_USER || "";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F7F7F5;font-family:Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:24px 16px;">
    <div style="background:#1B2A4A;color:#fff;border-radius:12px 12px 0 0;padding:20px 24px;">
      <div style="font-size:18px;font-weight:bold;">${esc(APP_NAME)}</div>
    </div>
    <div style="background:#ffffff;border-radius:0 0 12px 12px;padding:24px;color:#1B2A4A;line-height:1.6;font-size:15px;">
      <h2 style="margin-top:0;color:#1B2A4A;">${esc(title)}</h2>
      ${bodyHtml}
      <p style="color:#888;font-size:13px;margin-top:32px;">This is an automated message from ${esc(APP_NAME)}.</p>
    </div>
  </div>
</body></html>`;
}

export async function sendMail(
  to: string,
  subject: string,
  title: string,
  bodyHtml: string,
  options?: { replyTo?: string }
) {
  const t = transporter();
  if (!t) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[mail:dev] To: ${to} | Subject: ${subject}\n${bodyHtml.replace(/<[^>]+>/g, " ")}`);
      return;
    }
    throw new Error("Email is not configured — SMTP_USER / SMTP_APP_PASSWORD missing.");
  }
  await t.sendMail({
    from: `"${APP_NAME}" <${fromAddress()}>`,
    to,
    subject,
    html: layout(title, bodyHtml),
    replyTo: options?.replyTo || process.env.EMAIL_REPLY_TO || undefined,
  });
}

// Plain personal message: text plus minimal HTML, no header banner.
async function sendPlainMail(to: string, subject: string, text: string, bodyHtml: string) {
  const t = transporter();
  if (!t) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[mail:dev] To: ${to} | Subject: ${subject}\n${text}`);
      return;
    }
    throw new Error("Email is not configured — SMTP_USER / SMTP_APP_PASSWORD missing.");
  }
  await t.sendMail({
    from: `"${APP_NAME}" <${fromAddress()}>`,
    to,
    subject,
    text,
    html: `<!doctype html><html><body style="margin:0;padding:16px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;">${bodyHtml}</body></html>`,
    replyTo: process.env.EMAIL_REPLY_TO || undefined,
  });
}

export async function sendOtpEmail(to: string, code: string) {
  const text = [
    `Your verification code is ${code}.`,
    "",
    "It expires in 10 minutes. If you didn't ask for it, you can ignore this email.",
    "",
    APP_NAME,
  ].join("\n");
  await sendPlainMail(
    to,
    `${code} is your verification code`,
    text,
    `<p>Your verification code is <strong>${code}</strong>.</p>
     <p>It expires in 10 minutes. If you didn't ask for it, you can ignore this email.</p>
     <p>${esc(APP_NAME)}</p>`
  );
}

export type RequestSummaryLine = { model: string; qty: number };

function summaryTable(lines: RequestSummaryLine[]): string {
  return `<table style="border-collapse:collapse;width:100%;margin:12px 0;">${lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${esc(l.model)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;">× ${esc(String(l.qty))}</td></tr>`
    )
    .join("")}</table>`;
}

export async function sendRequestReceived(to: string, requestId: string, org: string, lines: RequestSummaryLine[]) {
  await sendMail(
    to,
    `Request ${requestId} received`,
    "We received your request",
    `<p>Dear ${esc(org)},</p>
     <p>Thank you — your laptop request has been received and is pending review.</p>
     <p><strong>Request ID: ${esc(requestId)}</strong></p>
     ${summaryTable(lines)}
     <p>We will email you as soon as a decision is made. You can also track your request anytime using the "Track Request" page.</p>`
  );
}

export async function sendApproved(to: string, requestId: string, org: string, lines: RequestSummaryLine[], note?: string | null) {
  await sendMail(
    to,
    `Request ${requestId} approved 🎉`,
    "Your request has been approved",
    `<p>Dear ${esc(org)},</p>
     <p>Great news — your request has been <strong style="color:#0E7C7B;">approved</strong> with the following laptops:</p>
     ${summaryTable(lines)}
     ${note ? `<p><em>Note from our team: ${esc(note)}</em></p>` : ""}
     <p>We are now processing your laptops for delivery. You will receive updates as your request moves through preparation and delivery.</p>`
  );
}

export async function sendRejected(to: string, requestId: string, org: string, note?: string | null) {
  await sendMail(
    to,
    `Update on request ${requestId}`,
    "Update on your request",
    `<p>Dear ${esc(org)},</p>
     <p>Thank you for your interest. Unfortunately we are unable to fulfil your request (${esc(requestId)}) at this time.</p>
     ${note ? `<p><em>Note from our team: ${esc(note)}</em></p>` : ""}
     <p>Laptop stock changes over time — you are very welcome to submit a new request in future.</p>`
  );
}

export type DonationNotice = {
  donationId: string;
  name: string;
  email: string;
  phone: string | null;
  quantity: number;
  brand: string;
  model: string | null;
  approximateAge: string | null;
  condition: string | null;
  chargerIncluded: string;
  dataWiped: string | null;
  handover: string | null;
  location: string | null;
  notes: string | null;
};

function donationRows(details: DonationNotice): string {
  const rows: [string, string | null][] = [
    ["Name", details.name],
    ["Email", details.email],
    ["Phone", details.phone],
    ["Number of laptops", String(details.quantity)],
    ["Brand", details.brand],
    ["Model", details.model],
    ["Approximate age", details.approximateAge],
    ["Condition", details.condition],
    ["Charger included", details.chargerIncluded],
    ["Data wiped", details.dataWiped],
    ["Preferred handover", details.handover],
    ["Area", details.location],
    ["Notes", details.notes],
  ];
  return `<table style="border-collapse:collapse;width:100%;margin:12px 0;">${rows
    .filter((row): row is [string, string] => Boolean(row[1]))
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#5c6b86;vertical-align:top;width:42%;">${esc(label)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;">${esc(value).replace(/\n/g, "<br>")}</td></tr>`
    )
    .join("")}</table>`;
}

export async function sendDonationThanks(to: string, details: DonationNotice) {
  const lines: [string, string | null][] = [
    ["Brand", details.brand],
    ["Number of laptops", String(details.quantity)],
    ["Charger included", details.chargerIncluded],
    ["Model", details.model],
    ["Approximate age", details.approximateAge],
    ["Condition", details.condition],
    ["Data wiped", details.dataWiped],
    ["Preferred handover", details.handover],
    ["Area", details.location],
    ["Notes", details.notes],
  ];
  const filled = lines.filter((line): line is [string, string] => Boolean(line[1]));
  const text = [
    `Hello ${details.name},`,
    "",
    `We received your laptop donation ${details.donationId}.`,
    "",
    ...filled.map(([label, value]) => `${label}: ${value}`),
    "",
    "We'll write back to this email about the handover.",
    "",
    "If you can, please back up anything you want to keep and wipe the laptop before you hand it over. If you're not sure how, reply to this email and we'll help.",
    "",
    APP_NAME,
  ].join("\n");
  const html = [
    `<p>Hello ${esc(details.name)},</p>`,
    `<p>We received your laptop donation ${esc(details.donationId)}.</p>`,
    `<p>${filled.map(([label, value]) => `${esc(label)}: ${esc(value).replace(/\n/g, "<br>")}`).join("<br>")}</p>`,
    `<p>We'll write back to this email about the handover.</p>`,
    `<p>If you can, please back up anything you want to keep and wipe the laptop before you hand it over. If you're not sure how, reply to this email and we'll help.</p>`,
    `<p>${esc(APP_NAME)}</p>`,
  ].join("");
  await sendPlainMail(to, `Your laptop donation ${details.donationId} received`, text, html);
}

export async function sendDonationAdminNotice(details: DonationNotice) {
  const to = (process.env.ADMIN_EMAIL ?? "").trim();
  if (!to) {
    console.warn("[donation] ADMIN_EMAIL is not set — admin notification skipped");
    return;
  }
  await sendMail(
    to,
    `New laptop offer ${details.donationId}`,
    "New laptop offer",
    `<p>Someone offered a laptop on the Donate page.</p>
     <p><strong>Is the charger included?</strong> ${esc(details.chargerIncluded)}</p>
     ${donationRows(details)}`,
    { replyTo: details.email }
  );
}

export async function sendStatusUpdate(to: string, requestId: string, org: string, status: string) {
  const friendly: Record<string, string> = {
    "Out for Delivery": "Your laptops are out for delivery",
    Delivered: "Your laptops have been delivered",
  };
  await sendMail(
    to,
    `Request ${requestId}: ${status}`,
    friendly[status] || `Status update: ${status}`,
    `<p>Dear ${esc(org)},</p>
     <p>Your request <strong>${esc(requestId)}</strong> is now: <strong style="color:#0E7C7B;">${esc(status)}</strong>.</p>
     ${status === "Delivered" ? "<p>We hope these laptops power new possibilities for your community. Thank you for the work you do! 💙</p>" : "<p>We will keep you posted on further updates.</p>"}`
  );
}
