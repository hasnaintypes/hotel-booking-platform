import { t, type NotificationLocale } from "./catalogue";
import type { Branding, RenderedEmail } from "./types";
import { escapeHtml } from "./types";

export type LayoutRow = { label: string; value: string };

export type LayoutInput = {
  branding: Branding;
  locale: NotificationLocale;
  subject: string;
  heading: string;
  intro: string;
  rows?: LayoutRow[];
  /** Paragraphs shown above the rows. */
  paragraphs?: string[];
  button?: { label: string; url: string };
  notes?: string[];
};

/**
 * One shell for every template. Layout is table-based with inline CSS so it survives the
 * conservative HTML renderers used by mail clients; nothing here loads external assets.
 */
export function renderLayout(input: LayoutInput): RenderedEmail {
  const { branding, locale } = input;
  const support = t(locale, "layout.support", { email: branding.supportEmail });
  const footer = t(locale, "layout.footer", { brand: branding.name });

  const rowsHtml = (input.rows ?? [])
    .map(
      (row) =>
        `<tr><td style="padding:6px 0;color:#5b6b64;font-size:14px;">${escapeHtml(row.label)}</td>` +
        `<td style="padding:6px 0;color:#17251f;font-size:14px;text-align:right;font-weight:600;">${escapeHtml(row.value)}</td></tr>`,
    )
    .join("");

  const paragraphsHtml = (input.paragraphs ?? [])
    .map(
      (paragraph) =>
        `<p style="margin:0 0 12px;color:#17251f;font-size:15px;line-height:1.6;">${escapeHtml(paragraph)}</p>`,
    )
    .join("");

  const notesHtml = (input.notes ?? [])
    .map(
      (note) =>
        `<p style="margin:16px 0 0;color:#5b6b64;font-size:13px;line-height:1.6;">${escapeHtml(note)}</p>`,
    )
    .join("");

  const buttonHtml = input.button
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(input.button.url)}" style="background:${escapeHtml(branding.color)};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-size:15px;display:inline-block;">${escapeHtml(input.button.label)}</a></p>`
    : "";

  const logoHtml = branding.logoUrl
    ? `<img src="${escapeHtml(branding.logoUrl)}" alt="${escapeHtml(branding.name)}" height="32" style="display:block;margin-bottom:16px;" />`
    : "";

  const html = `<!doctype html>
<html lang="${escapeHtml(locale)}">
  <body style="margin:0;padding:24px 12px;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;">
      <tr>
        <td style="background:${escapeHtml(branding.color)};padding:24px;">
          ${logoHtml}
          <span style="color:#ffffff;font-size:20px;font-weight:700;">${escapeHtml(branding.name)}</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px 24px 8px;">
          <h1 style="margin:0 0 16px;color:#17251f;font-size:22px;line-height:1.3;">${escapeHtml(input.heading)}</h1>
          <p style="margin:0 0 12px;color:#17251f;font-size:15px;line-height:1.6;">${escapeHtml(input.intro)}</p>
          ${paragraphsHtml}
        </td>
      </tr>
      ${
        rowsHtml
          ? `<tr><td style="padding:8px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table></td></tr>`
          : ""
      }
      <tr>
        <td style="padding:8px 24px 28px;">
          ${buttonHtml}
          ${notesHtml}
        </td>
      </tr>
      <tr>
        <td style="padding:18px 24px;background:#eef2f0;color:#5b6b64;font-size:12px;line-height:1.6;">
          ${escapeHtml(support)}<br />${escapeHtml(footer)}
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines = [
    branding.name,
    "",
    input.heading,
    "",
    input.intro,
    ...(input.paragraphs ?? []),
    ...(input.rows ?? []).map((row) => `${row.label}: ${row.value}`),
    ...(input.button ? ["", `${input.button.label}: ${input.button.url}`] : []),
    ...(input.notes ?? []),
    "",
    support,
    footer,
  ];

  return { subject: input.subject, html, text: textLines.join("\n") };
}
