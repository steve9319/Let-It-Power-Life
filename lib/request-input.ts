export type SubmitRequestInput = {
  organisationName: string;
  uen: string;
  contactPerson: string;
  country: string;
  phoneNumber: string;
  laptopUses: string;
  notes: string;
  finalRecipientOrg: string;
  finalRecipientCountry: string;
  proposedAllocation: string;
  items: { laptopId: string; quantity: number }[];
};

export type ParsedRequestItem = { laptopId: string; quantity: number };

export type ParsedRequest = {
  organisationName: string;
  uen: string | null;
  contactPerson: string | null;
  country: string | null;
  phoneNumber: string | null;
  laptopUses: string;
  notes: string | null;
  finalRecipientOrg: string;
  finalRecipientCountry: string | null;
  proposedAllocation: string | null;
  items: ParsedRequestItem[];
};

const MAX_ITEMS = 20;
const MAX_QTY = 100;

function clean(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanMultiline(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, max);
}

export function parseRequestInput(
  input: SubmitRequestInput
): { ok: true; value: ParsedRequest } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Please check the request form and try again." };
  }

  const organisationName = clean(input.organisationName, 200);
  if (!organisationName) return { ok: false, error: "Organisation name is required." };

  const laptopUses = cleanMultiline(input.laptopUses, 4000);
  if (!laptopUses) return { ok: false, error: "Please tell us how the laptops will be used." };

  const finalRecipientOrg = clean(input.finalRecipientOrg, 200);
  if (!finalRecipientOrg) return { ok: false, error: "Final recipient organisation is required." };

  const proposedAllocation = cleanMultiline(input.proposedAllocation, 2000);
  if (!proposedAllocation) return { ok: false, error: "Please describe the proposed allocation." };

  if (!Array.isArray(input.items)) {
    return { ok: false, error: "Please select at least one laptop." };
  }
  if (input.items.length > 50) {
    return { ok: false, error: "Too many laptop lines in this request." };
  }

  const combined = new Map<string, number>();
  for (const raw of input.items) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "Please check the selected laptops and try again." };
    }
    const laptopId = String(raw.laptopId ?? "").trim();
    const quantity = raw.quantity;
    if (!laptopId) continue;
    if (quantity === 0) continue;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
      return { ok: false, error: "Laptop quantities must be whole numbers greater than zero." };
    }
    combined.set(laptopId, (combined.get(laptopId) ?? 0) + quantity);
  }

  const items = [...combined.entries()].map(([laptopId, quantity]) => ({ laptopId, quantity }));
  if (items.length === 0) return { ok: false, error: "Please select at least one laptop." };
  if (items.length > MAX_ITEMS) {
    return { ok: false, error: `Please request at most ${MAX_ITEMS} different laptop models.` };
  }
  for (const item of items) {
    if (item.quantity > MAX_QTY) {
      return { ok: false, error: "Laptop quantities must be whole numbers greater than zero." };
    }
  }

  return {
    ok: true,
    value: {
      organisationName,
      uen: clean(input.uen, 40) || null,
      contactPerson: clean(input.contactPerson, 120) || null,
      country: clean(input.country, 80) || null,
      phoneNumber: clean(input.phoneNumber, 40) || null,
      laptopUses,
      notes: cleanMultiline(input.notes, 2000) || null,
      finalRecipientOrg,
      finalRecipientCountry: clean(input.finalRecipientCountry, 80) || null,
      proposedAllocation,
      items,
    },
  };
}
