import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const publicDirectory = resolve(scriptDirectory, "../public");
const content = JSON.parse(
  await readFile(resolve(scriptDirectory, "../src/legal/legal-pages.json"), "utf8"),
);
const languages = ["en", "ta", "si"];
const pages = ["privacy-policy", "terms", "data-deletion"];
const pageLabels = {
  "privacy-policy": "privacy",
  terms: "terms",
  "data-deletion": "deletion",
};
const languageNames = { en: "English", ta: "தமிழ்", si: "සිංහල" };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return entities[character];
  });
}

function pagePath(slug, language) {
  return `/${slug}/${language === "en" ? "" : `${language}/`}`;
}

function renderPage(slug, language) {
  const page = content.pages[slug][language];
  const labels = content.labels[language];
  const sections = page.sections
    .map((section) => {
      const paragraphs = (section.paragraphs ?? [])
        .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
        .join("\n");
      const items = section.items
        ? `<ul>${section.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
        : "";
      return `<section><h2>${escapeHtml(section.heading)}</h2>${paragraphs}${items}</section>`;
    })
    .join("\n");
  const legalLinks = pages
    .map(
      (target) =>
        `<a href="${pagePath(target, language)}">${escapeHtml(content.labels[language][pageLabels[target]])}</a>`,
    )
    .join("\n");
  const languageLinks = languages
    .map(
      (target) =>
        `<a href="${pagePath(slug, target)}" lang="${target}"${target === language ? ' aria-current="page"' : ""}>${languageNames[target]}</a>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="${escapeHtml(page.description)}">
    <meta name="robots" content="index,follow">
    <title>${escapeHtml(page.title)} | AlphaTradeCentre</title>
    <style>
      :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #20242a; background: #f7f9fc; }
      * { box-sizing: border-box; }
      body { margin: 0; line-height: 1.65; }
      a { color: #8e1119; text-underline-offset: .18em; }
      a:focus-visible { outline: 3px solid #ed1c24; outline-offset: 3px; border-radius: 3px; }
      .skip { position: absolute; left: -10000px; top: 1rem; z-index: 1; padding: .6rem 1rem; color: white; background: #15181d; }
      .skip:focus { left: 1rem; }
      header, footer { background: #15181d; color: white; }
      header { padding: 1rem max(1rem, calc((100% - 900px) / 2)); }
      header a { color: white; font-weight: 700; text-decoration: none; }
      main { width: min(900px, calc(100% - 2rem)); margin: 2rem auto; padding: clamp(1.25rem, 4vw, 3rem); background: white; border: 1px solid #dfe3e8; border-radius: 1rem; }
      h1, h2 { line-height: 1.25; color: #171a1f; }
      h1 { margin: 0; font-size: clamp(2rem, 5vw, 3rem); }
      h2 { margin: 2rem 0 .5rem; font-size: 1.25rem; }
      p { margin: .75rem 0; }
      ul { padding-left: 1.4rem; }
      li + li { margin-top: .6rem; }
      nav { display: flex; flex-wrap: wrap; gap: .5rem 1rem; margin-top: 1rem; }
      nav a { display: inline-flex; min-height: 2.75rem; align-items: center; }
      .meta { color: #505762; font-size: .95rem; }
      footer { padding: 1.25rem max(1rem, calc((100% - 900px) / 2)); }
      footer p { margin: .3rem 0; }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; } }
    </style>
  </head>
  <body>
    <a class="skip" href="#content">${escapeHtml(labels.skip)}</a>
    <header><a href="/" aria-label="${escapeHtml(labels.home)}">AlphaTradeCentre</a></header>
    <main id="content">
      <h1>${escapeHtml(page.title)}</h1>
      <p class="meta">${escapeHtml(labels.lastUpdated)}: ${escapeHtml(content.lastUpdated[language])}</p>
      <nav aria-label="${escapeHtml(labels.legalPages)}">${legalLinks}</nav>
      <nav aria-label="${escapeHtml(labels.languages)}">${languageLinks}</nav>
      ${sections}
    </main>
    <footer><p>${escapeHtml(labels.contact)}: <a href="mailto:admin@alphatradecentre.com">admin@alphatradecentre.com</a></p></footer>
  </body>
</html>
`;
}

let generated = 0;
for (const slug of pages) {
  for (const language of languages) {
    const page = content.pages[slug]?.[language];
    if (!page?.title || !page.description || !page.sections?.length) {
      throw new Error(`Missing legal page content: ${slug}/${language}`);
    }
    const html = renderPage(slug, language);
    if (
      !html.includes("admin@alphatradecentre.com") ||
      !html.includes(`<html lang="${language}">`)
    ) {
      throw new Error(`Legal page self-check failed: ${slug}/${language}`);
    }
    const languageDirectory = language === "en" ? "" : language;
    const output = resolve(publicDirectory, slug, languageDirectory, "index.html");
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, html, "utf8");
    generated += 1;
  }
}

if (generated !== pages.length * languages.length) {
  throw new Error(
    `Expected ${pages.length * languages.length} legal pages, generated ${generated}`,
  );
}
console.log(`Generated ${generated} static legal pages in English, Tamil, and Sinhala.`);
