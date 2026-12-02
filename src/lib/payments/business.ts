// The optional "Company / VAT number" box every checkout carries (December
// 2026, Jacob: "all checkouts need that"). One reading of the two fields, so
// every checkout accepts and refuses the same things in the same words.
//
// A company name alone puts it on the Stripe Customer and the line item
// ("Billed to …"), which Quaderno's Stripe connector prints on the invoice. A
// VAT number also goes onto the Customer as tax_id_data (stripeTaxIdTypeFor),
// from which Quaderno decides reverse-charge. It needs the company name, and
// starts with the two-letter country code (spaces, dots and dashes as typed
// are dropped: "BE 0123.456.789" reads as BE0123456789).

import { stripeTaxIdTypeFor } from '../registrations/stripe';

export type BusinessFields = {
  companyName: string | null;
  vatNumber: string | null;
};

export function readBusinessFields(payload: {
  company_name?: unknown;
  vat_number?: unknown;
}): BusinessFields & { error: string | null } {
  const companyName =
    typeof payload.company_name === 'string' ? payload.company_name.trim().slice(0, 200) || null : null;
  const vatRaw = typeof payload.vat_number === 'string' ? payload.vat_number.trim().replace(/[\s.\-]+/g, '') : '';
  const vatNumber = vatRaw ? vatRaw.toUpperCase() : null;
  let error: string | null = null;
  if (vatNumber && !companyName) {
    error = 'Please add your company name to use a VAT number.';
  } else if (vatNumber && !/^[A-Z]{2}[A-Z0-9]{6,14}$/.test(vatNumber)) {
    error =
      'That VAT number does not look right. It should start with the two-letter country code (e.g. BE0123456789).';
  }
  return { companyName, vatNumber, error };
}

/** The Stripe Customer's name, description, tax id and metadata for a buyer. */
export function businessCustomerFields(
  b: BusinessFields,
  person: { firstName: string; lastName: string },
): {
  name: string;
  tax_id?: { type: 'eu_vat' | 'gb_vat'; value: string };
  metadata: Record<string, string>;
} {
  const full = `${person.firstName} ${person.lastName}`.trim();
  const taxIdType = b.vatNumber ? stripeTaxIdTypeFor(b.vatNumber.slice(0, 2)) : null;
  return {
    name: b.companyName ? `${b.companyName} (${full})` : full,
    ...(b.vatNumber && taxIdType ? { tax_id: { type: taxIdType, value: b.vatNumber } } : {}),
    metadata: businessMetadata(b),
  };
}

export function businessMetadata(b: BusinessFields): Record<string, string> {
  return {
    ...(b.companyName ? { company_name: b.companyName } : {}),
    ...(b.vatNumber ? { vat_number: b.vatNumber } : {}),
  };
}

/** "Billed to …" for a line item, or undefined. */
export function billedTo(b: BusinessFields, label?: string): string | undefined {
  if (!b.companyName) return undefined;
  return label ? `${label} · Billed to ${b.companyName}` : `Billed to ${b.companyName}`;
}
