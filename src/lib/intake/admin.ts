// Helpers used by the /admin/intakes views to keep the page templates lean.
// All input here is treated as untrusted (markdown comes from Claude, payload
// from the deelnemer) — every string is HTML-escaped before being woven into
// rendered output.

import { STEPS, type StepDef } from './steps';
import { builtInStepsFor, extraSteps, type IntakeFlow } from './flows';
import { STEP_COPY } from './copy';
import { normalizeClassification } from './system-prompt';

export interface IntakeRow {
  id: string;
  event_code: string;
  locale: 'nl' | 'en' | string;
  email: string;
  full_name: string | null;
  payload_json: string;
  assessment_md: string | null;
  classification: string | null;
  assessment_error: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export function pillClassFor(classification: string | null | undefined): string {
  // Three classes (SAFE / KEEP AN EYE / RED FLAG); an old value reads as its new one.
  switch (normalizeClassification(classification)) {
    case 'SAFE': return 'adm-pill--class-veilig';
    case 'KEEP AN EYE': return 'adm-pill--class-investigate';
    case 'RED FLAG': return 'adm-pill--class-red';
    default: return 'adm-pill--class-none';
  }
}

export function classificationLabel(classification: string | null | undefined): string {
  if (!classification) return 'No assessment';
  return normalizeClassification(classification) ?? classification;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Tiny markdown → HTML renderer for the assessment.
// Handles: ## h2, ### h3, **bold**, *italic*, paragraphs, bullet
// lists (flat or nested via leading whitespace). Everything is
// escaped before structural tags are added back.
export function renderAssessmentMarkdown(md: string): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  // listStack tracks indent widths so nested lists open/close cleanly.
  const listStack: number[] = [];
  const closeListsTo = (targetDepth: number) => {
    while (listStack.length > targetDepth) {
      out.push('</ul>');
      listStack.pop();
    }
  };
  let paragraphBuf: string[] = [];
  const flushPara = () => {
    if (paragraphBuf.length === 0) return;
    const text = paragraphBuf.join(' ').trim();
    if (text) out.push(`<p>${inlineFormat(text)}</p>`);
    paragraphBuf = [];
  };
  const flushAll = () => {
    flushPara();
    closeListsTo(0);
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (line.trim() === '') {
      flushAll();
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      flushAll();
      out.push(`<h2>${inlineFormat(h2[1]!)}</h2>`);
      continue;
    }
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) {
      flushAll();
      out.push(`<h3>${inlineFormat(h3[1]!)}</h3>`);
      continue;
    }
    const li = /^(\s*)[-*]\s+(.+)$/.exec(line);
    if (li) {
      flushPara();
      const indent = li[1]!.length;
      // Open new nested list when indent grows; close lists when it shrinks.
      if (listStack.length === 0 || indent > listStack[listStack.length - 1]!) {
        out.push('<ul>');
        listStack.push(indent);
      } else {
        while (listStack.length > 1 && indent < listStack[listStack.length - 1]!) {
          out.push('</ul>');
          listStack.pop();
        }
      }
      out.push(`<li>${inlineFormat(li[2]!)}</li>`);
      continue;
    }
    closeListsTo(0);
    paragraphBuf.push(line);
  }
  flushAll();
  return out.join('\n');
}

// Pull the "### Korte samenvatting" block out of an assessment, so the
// admin detail page can foreground it at the top. Returns the text
// (without the heading) up to the next heading, trimmed.
export function extractSummary(md: string | null | undefined): string {
  if (!md) return '';
  const lines = md.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    if (/^###\s+(Korte\s+samenvatting|Short\s+summary)/i.test(lines[i]!)) {
      i++;
      const out: string[] = [];
      while (i < lines.length && !/^#{1,6}\s+/.test(lines[i]!)) {
        out.push(lines[i]!);
        i++;
      }
      return out.join('\n').trim();
    }
    i++;
  }
  return '';
}

// Drop the leading "## Assessment: <CLASS>" line from an assessment, so a
// view that already shows the classification (e.g. as a pill in a header)
// doesn't repeat it. Everything else — the "**Deelnemer:**" line, the
// summary and all the bullet sections — is kept intact.
export function stripClassificationHeading(md: string): string {
  return md.replace(/^\s*##\s*Assessment\s*:.*(?:\r?\n)?/i, '').trimStart();
}

function inlineFormat(s: string): string {
  // Escape first, then re-inject markup for **bold** and *italic*.
  let h = escapeHtml(s);
  h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return h;
}

// Translate one stored answer back to a human-readable string, using the
// NL labels so it matches what Jacob sees in the email assessment.
export function renderAnswer(step: StepDef, value: unknown): string {
  if (value === undefined || value === null) return '—';
  const labels = STEP_COPY.nl[step.key]?.options;
  switch (step.type) {
    case 'text':
    case 'email':
    case 'number':
    case 'textarea':
      return typeof value === 'string' && value.trim() ? value.trim() : '—';
    case 'radio':
      if (typeof value !== 'string' || !value) return '—';
      return labels?.[value] ?? value;
    case 'checkboxes':
      if (!Array.isArray(value) || value.length === 0) return '—';
      return value
        .filter((v): v is string => typeof v === 'string')
        .map((v) => labels?.[v] ?? v)
        .join(', ');
    case 'consent': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return '—';
      const map = value as Record<string, boolean>;
      const checked = Object.entries(map)
        .filter(([, v]) => v === true)
        .map(([k]) => k);
      if (checked.length === 0) return '—';
      return checked.join(', ');
    }
    default:
      return '—';
  }
}

export interface QAItem {
  question: string;
  answer: string;
}

// Build the same ordered Q→A list the assessor email uses, for the
// admin detail page.
// What the program asks today (its flow, else the kind's default), plus any
// question this intake answered that the flow has since dropped.
export function buildQAList(
  payload: Record<string, unknown>,
  kind: 'retreat' | 'course' = 'retreat',
  flow: IntakeFlow | null = null,
): QAItem[] {
  const out: QAItem[] = [];
  const asked = new Set(builtInStepsFor(kind, flow).map((s) => s.key));
  const answered = (k: string) => payload[k] !== undefined && payload[k] !== null && payload[k] !== '';
  const carried = new Set(
    Array.isArray(payload._carried) ? (payload._carried as unknown[]).filter((k): k is string => typeof k === 'string') : [],
  );
  for (const step of STEPS.filter((s) => asked.has(s.key) || answered(s.key))) {
    if (step.type === 'intro' || step.type === 'pause') continue;
    const nl = STEP_COPY.nl[step.key];
    const heading = `${nl?.title ?? step.key}${carried.has(step.key) ? ' (uit de eerdere intake)' : ''}`;
    out.push({
      question: heading,
      answer: renderAnswer(step, payload[step.key]),
    });
  }
  // The program's own questions (stored as extra_<key>).
  const own = extraSteps(flow?.extra, 'nl');
  for (const step of own.steps) {
    if (step.type === 'pause') continue;
    out.push({
      question: own.copy[step.key]?.title ?? step.key,
      answer: renderOwnAnswer(payload[step.key], own.copy[step.key]?.options),
    });
  }
  return out;
}

function renderOwnAnswer(raw: unknown, labels?: Record<string, string>): string {
  const label = (v: unknown) => (labels && typeof v === 'string' && labels[v]) || String(v);
  if (Array.isArray(raw)) return raw.length ? raw.map(label).join(', ') : '—';
  if (typeof raw === 'string' && raw.trim()) return label(raw.trim());
  if (typeof raw === 'number') return String(raw);
  return '—';
}
