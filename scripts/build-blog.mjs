// Turns blog/posts/*.md into static pages: blog/<slug>.html, blog/index.html,
// blog/rss.xml, and refreshes sitemap.xml. Run with: npm run blog
import { readFile, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked, Renderer } from 'marked'
import { markedHighlight } from 'marked-highlight'
import hljs from 'highlight.js'

const SITE = 'https://phoenix-teal-kappa.vercel.app'
const AUTHOR = 'Hanh Doan'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const POSTS_DIR = path.join(ROOT, 'blog', 'posts')
const OUT_DIR = path.join(ROOT, 'blog')

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const slugify = (s) => s.toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
  .replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const fmtDate = (iso) => new Date(iso + 'T00:00:00Z')
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

// Minimal front matter: `key: value` lines, and `tags: [a, b]`.
function parseFrontMatter(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/)
  if (!m) return { data: {}, body: raw }
  const data = {}
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const key = line.slice(0, i).trim()
    let val = line.slice(i + 1).trim()
    if (val.startsWith('[') && val.endsWith(']')) {
      val = val.slice(1, -1).split(',').map((v) => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
    } else {
      val = val.replace(/^["']|["']$/g, '')
    }
    data[key] = val
  }
  return { data, body: raw.slice(m[0].length) }
}

function render(markdown) {
  const toc = []
  const used = new Set()
  const marked = new Marked(markedHighlight({
    emptyLangClass: 'hljs',
    langPrefix: 'hljs language-',
    highlight(code, lang) {
      const language = hljs.getLanguage(lang) ? lang : 'plaintext'
      return hljs.highlight(code, { language }).value
    },
  }))
  marked.use({
    gfm: true,
    renderer: {
      heading(token) {
        const html = this.parser.parseInline(token.tokens)
        if (token.depth === 1) return '' // the page title comes from front matter
        let id = slugify(token.text) || 'section'
        while (used.has(id)) id += '-2'
        used.add(id)
        // html is already escaped by marked; strip tags only
        if (token.depth === 2) toc.push({ id, text: html.replace(/<[^>]+>/g, '') })
        return `<h${token.depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${html}</h${token.depth}>\n`
      },
      table(token) {
        // Let marked build the table, then wrap it so wide tables scroll on phones
        const html = Renderer.prototype.table.call(this, token)
        return `<div class="table-wrap">${html}</div>`
      },
      code(token) {
        const lang = token.lang || ''
        const label = lang ? `<span class="code-lang">${esc(lang)}</span>` : ''
        const body = token.escaped ? token.text : esc(token.text)
        return `<div class="code">${label}<button class="copy" type="button">Copy</button><pre><code class="hljs language-${esc(lang)}">${body}</code></pre></div>\n`
      },
    },
  })
  const html = marked.parse(markdown)
  return { html, toc }
}

const head = ({ title, description, url, type, date, tags }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="author" content="${AUTHOR}">
<meta name="theme-color" content="#070A12">
<link rel="canonical" href="${url}">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="${AUTHOR}, writing" href="/blog/rss.xml">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${AUTHOR}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${date ? `<meta property="article:published_time" content="${date}">\n` : ''}${(tags || []).map((t) => `<meta property="article:tag" content="${esc(t)}">`).join('\n')}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}/og.jpg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=JetBrains+Mono:wght@400..700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&display=swap">
<link rel="stylesheet" href="/blog/blog.css">
</head>`

const siteHeader = `<header class="bhead">
  <div class="bwrap bhead-in">
    <a class="brand" href="/"><i aria-hidden="true"></i>Hanh Doan</a>
    <nav aria-label="Site">
      <a href="/#work">Work</a>
      <a href="/blog" aria-current="page">Writing</a>
      <a href="/#contact">Contact</a>
    </nav>
  </div>
</header>`

const siteFooter = `<footer class="bfoot">
  <div class="bwrap bfoot-in">
    <span>&copy; ${new Date().getFullYear()} ${AUTHOR}</span>
    <span><a href="/blog/rss.xml">RSS</a> &middot; <a href="/#contact">Contact</a> &middot; <a href="/">Portfolio</a></span>
  </div>
</footer>`

const copyScript = `<script>
document.addEventListener('click', function (e) {
  var b = e.target.closest('.copy'); if (!b) return;
  var t = b.parentElement.querySelector('pre').innerText;
  var done = function (m) { b.textContent = m; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
  try { navigator.clipboard.writeText(t).then(function () { done('Copied'); }, function () { done('Select to copy'); }); }
  catch (err) { done('Select to copy'); }
});
</script>`

function postPage(post) {
  const url = `${SITE}/blog/${post.slug}`
  const tags = post.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')
  const toc = post.toc.length
    ? `<aside class="toc" aria-label="On this page"><p>On this page</p><ol>${post.toc.map((h) => `<li><a href="#${h.id}">${h.text}</a></li>`).join('')}</ol></aside>`
    : ''
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    author: { '@type': 'Person', name: AUTHOR, url: SITE },
    url,
    keywords: post.tags.join(', '),
  }
  return `${head({ title: `${post.title} | ${AUTHOR}`, description: post.description, url, type: 'article', date: post.date, tags: post.tags })}
<body>
${siteHeader}
<main>
  <div class="bwrap">
    <a class="back" href="/blog">&larr; All writing</a>
    <header class="post-head">
      <p class="label">${esc(post.series || 'Field notes')}</p>
      <h1>${esc(post.title)}</h1>
      <p class="dek">${esc(post.description)}</p>
      <p class="meta"><time datetime="${post.date}">${fmtDate(post.date)}</time> &middot; ${post.minutes} min read</p>
      <div class="tags">${tags}</div>
    </header>
    <div class="post-grid">
      <article class="prose">
${post.html}
      </article>
      ${toc}
    </div>
    <section class="cta">
      <h2>Building something on Supabase?</h2>
      <p>I design the schema, the access rules and the tests that prove them. Tell me what you are building.</p>
      <a class="btn" href="/#contact">Get in touch</a>
    </section>
  </div>
</main>
${siteFooter}
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
${copyScript}
</body>
</html>
`
}

function indexPage(posts) {
  const url = `${SITE}/blog`
  const items = posts.map((p) => `      <li class="card">
        <a href="/blog/${p.slug}">
          <p class="meta"><time datetime="${p.date}">${fmtDate(p.date)}</time> &middot; ${p.minutes} min read</p>
          <h2>${esc(p.title)}</h2>
          <p>${esc(p.description)}</p>
          <div class="tags">${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        </a>
      </li>`).join('\n')
  return `${head({ title: `Writing | ${AUTHOR}`, description: 'Notes from building fullstack systems: Supabase, PostgreSQL, NextJS, and working with AI.', url, type: 'website' })}
<body>
${siteHeader}
<main>
  <div class="bwrap">
    <header class="list-head">
      <p class="label">Writing</p>
      <h1>Field notes from building fullstack systems.</h1>
      <p class="dek">Supabase, PostgreSQL, NextJS, and working with AI. Written as I build.</p>
    </header>
    <ol class="cards">
${items}
    </ol>
  </div>
</main>
${siteFooter}
</body>
</html>
`
}

function rss(posts) {
  const items = posts.map((p) => `    <item>
      <title>${esc(p.title)}</title>
      <link>${SITE}/blog/${p.slug}</link>
      <guid>${SITE}/blog/${p.slug}</guid>
      <pubDate>${new Date(p.date + 'T00:00:00Z').toUTCString()}</pubDate>
      <description>${esc(p.description)}</description>
    </item>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${AUTHOR}, writing</title>
    <link>${SITE}/blog</link>
    <description>Notes from building fullstack systems.</description>
    <language>en</language>
${items}
  </channel>
</rss>
`
}

function sitemap(posts) {
  const urls = [`${SITE}/`, `${SITE}/blog`, ...posts.map((p) => `${SITE}/blog/${p.slug}`)]
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`
}

const files = (await readdir(POSTS_DIR)).filter((f) => f.endsWith('.md'))
const posts = []
for (const file of files) {
  const raw = await readFile(path.join(POSTS_DIR, file), 'utf8')
  const { data, body } = parseFrontMatter(raw.replace(/\r\n/g, '\n'))
  if (String(data.draft) === 'true') continue
  for (const key of ['title', 'description', 'date']) {
    if (!data[key]) throw new Error(`${file}: missing "${key}" in front matter`)
  }
  const { html, toc } = render(body)
  const words = body.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length
  posts.push({
    ...data,
    slug: data.slug || file.replace(/\.md$/, ''),
    tags: Array.isArray(data.tags) ? data.tags : [],
    minutes: Math.max(1, Math.round(words / 220)),
    html,
    toc,
  })
}
posts.sort((a, b) => b.date.localeCompare(a.date))

for (const post of posts) {
  await writeFile(path.join(OUT_DIR, `${post.slug}.html`), postPage(post))
}
await writeFile(path.join(OUT_DIR, 'index.html'), indexPage(posts))
await writeFile(path.join(OUT_DIR, 'rss.xml'), rss(posts))
await writeFile(path.join(ROOT, 'sitemap.xml'), sitemap(posts))
console.log(`Built ${posts.length} post(s): ${posts.map((p) => `/blog/${p.slug}`).join(', ')}`)
