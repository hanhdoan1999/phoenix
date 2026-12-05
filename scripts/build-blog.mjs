// Turns blog/posts/*.md into static pages: blog/<slug>.html, blog/index.html,
// blog/series/<key>.html, a share image per page in blog/og/, blog/rss.xml,
// and refreshes sitemap.xml. Run with: npm run blog
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked, Renderer } from 'marked'
import { markedHighlight } from 'marked-highlight'
import hljs from 'highlight.js'
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'

const SITE = 'https://phoenix-teal-kappa.vercel.app'
const AUTHOR = 'Hanh Doan'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const POSTS_DIR = path.join(ROOT, 'blog', 'posts')
const OUT_DIR = path.join(ROOT, 'blog')
const DEMOS_DIR = path.join(ROOT, 'blog', 'demos')
const OG_DIR = path.join(ROOT, 'blog', 'og')
const SERIES = JSON.parse(await readFile(path.join(ROOT, 'blog', 'series.json'), 'utf8'))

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

// `::demo[name]` on its own line embeds blog/demos/<name>.html in the post.
const DEMO_LINE = /^::demo\[([a-z0-9-]+)\]\s*$/gm

async function embedDemos(html) {
  const names = [...html.matchAll(/<!--demo:([a-z0-9-]+)-->/g)].map((m) => m[1])
  for (const name of new Set(names)) {
    const file = path.join(DEMOS_DIR, `${name}.html`)
    let body
    try { body = await readFile(file, 'utf8') } catch { throw new Error(`::demo[${name}]: ${path.relative(ROOT, file)} not found`) }
    const figure = `<figure class="demo" id="demo-${name}">\n${body.trim()}\n</figure>\n`
    html = html.split(`<!--demo:${name}-->`).join(figure)
  }
  return html
}

function render(markdown) {
  markdown = markdown.replace(DEMO_LINE, (_, name) => `<!--demo:${name}-->`)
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

const head = ({ title, description, url, type, date, tags, image }) => `<!doctype html>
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
<meta property="og:image" content="${SITE}${image || '/og.jpg'}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${date ? `<meta property="article:published_time" content="${date}">\n` : ''}${(tags || []).map((t) => `<meta property="article:tag" content="${esc(t)}">`).join('\n')}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}${image || '/og.jpg'}">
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

function seriesBox(post) {
  const s = post.series
  if (!s) return ''
  const items = s.parts.map((p, i) => {
    const n = `<span class="sp-n">${String(i + 1).padStart(2, '0')}</span>`
    if (i === s.index) return `<li class="current" aria-current="page">${n}<span>${esc(p.title)}</span></li>`
    if (p.slug) return `<li>${n}<a href="/blog/${p.slug}">${esc(p.title)}</a></li>`
    return `<li class="soon">${n}<span>${esc(p.title)} <em>coming soon</em></span></li>`
  }).join('')
  return `<details class="series-box">
      <summary><span>Part ${s.index + 1} of ${s.parts.length}</span> in <strong>${esc(s.title)}</strong></summary>
      <ol>${items}</ol>
      <a class="series-all" href="/blog/series/${s.key}">About this series &rarr;</a>
    </details>`
}

function seriesNav(post) {
  const s = post.series
  if (!s) return ''
  const cell = (p, i, dir) => {
    if (!p) return '<span></span>'
    const lab = `${dir === 'prev' ? '&larr; Previous' : 'Next &rarr;'} &middot; Part ${i + 1}`
    return p.slug
      ? `<a class="sn ${dir}" href="/blog/${p.slug}"><span class="sn-l">${lab}</span><span class="sn-t">${esc(p.title)}</span></a>`
      : `<div class="sn ${dir} soon"><span class="sn-l">${lab} &middot; coming soon</span><span class="sn-t">${esc(p.title)}</span></div>`
  }
  return `<nav class="series-nav" aria-label="${esc(s.title)}">
      ${cell(s.parts[s.index - 1], s.index - 1, 'prev')}
      ${cell(s.parts[s.index + 1], s.index + 1, 'next')}
    </nav>`
}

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
    image: `${SITE}/blog/og/${post.slug}.png`,
    ...(post.series ? { isPartOf: { '@type': 'CreativeWorkSeries', name: post.series.title, url: `${SITE}/blog/series/${post.series.key}` } } : {}),
  }
  return `${head({ title: `${post.title} | ${AUTHOR}`, description: post.description, url, type: 'article', date: post.date, tags: post.tags, image: `/blog/og/${post.slug}.png` })}
<body>
${siteHeader}
<main>
  <div class="bwrap">
    <a class="back" href="/blog">&larr; All writing</a>
    <header class="post-head">
      ${post.series
        ? `<p class="label"><a href="/blog/series/${post.series.key}">${esc(post.series.title)}</a> &middot; Part ${post.series.index + 1}</p>`
        : '<p class="label">Field notes</p>'}
      <h1>${esc(post.title)}</h1>
      <p class="dek">${esc(post.description)}</p>
      <p class="meta"><time datetime="${post.date}">${fmtDate(post.date)}</time> &middot; ${post.minutes} min read</p>
      <div class="tags">${tags}</div>
    </header>
    ${seriesBox(post)}
    <div class="post-grid">
      <article class="prose">
${post.html}
      </article>
      ${toc}
    </div>
    ${seriesNav(post)}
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
  const series = Object.entries(SERIES).map(([key, s]) => {
    const live = s.parts.filter((p) => p.slug && posts.some((x) => x.slug === p.slug)).length
    return `      <a class="series-card" href="/blog/series/${key}">
        <span class="sc-k">Series &middot; ${live} of ${s.parts.length} parts published</span>
        <span class="sc-t">${esc(s.title)}</span>
        <span class="sc-d">${esc(s.description)}</span>
      </a>`
  }).join('\n')
  const items = posts.map((p) => `      <li class="card">
        <a href="/blog/${p.slug}">
          ${p.series ? `<p class="card-series">${esc(p.series.title)} &middot; Part ${p.series.index + 1}</p>` : ''}
          <p class="meta"><time datetime="${p.date}">${fmtDate(p.date)}</time> &middot; ${p.minutes} min read</p>
          <h2>${esc(p.title)}</h2>
          <p>${esc(p.description)}</p>
          <div class="tags">${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        </a>
      </li>`).join('\n')
  return `${head({ title: `Writing | ${AUTHOR}`, description: 'Notes from building fullstack systems: Supabase, PostgreSQL, NextJS, and working with AI.', url, type: 'website', image: '/blog/og/index.png' })}
<body>
${siteHeader}
<main>
  <div class="bwrap">
    <header class="list-head">
      <p class="label">Writing</p>
      <h1>Field notes from building fullstack systems.</h1>
      <p class="dek">Supabase, PostgreSQL, NextJS, and working with AI. Written as I build.</p>
    </header>
    <div class="series-list">
${series}
    </div>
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

function seriesPage(key, s, posts) {
  const url = `${SITE}/blog/series/${key}`
  const items = s.parts.map((p, i) => {
    const post = p.slug && posts.find((x) => x.slug === p.slug)
    const n = `<span class="sp-n">Part ${i + 1}</span>`
    if (!post) return `      <li class="card soon"><div>${n}<h2>${esc(p.title)}</h2><p class="meta">Coming soon</p></div></li>`
    return `      <li class="card">
        <a href="/blog/${post.slug}">
          ${n}
          <h2>${esc(post.title)}</h2>
          <p>${esc(post.description)}</p>
          <p class="meta"><time datetime="${post.date}">${fmtDate(post.date)}</time> &middot; ${post.minutes} min read</p>
        </a>
      </li>`
  }).join('\n')
  return `${head({ title: `${s.title}, a series | ${AUTHOR}`, description: s.description, url, type: 'website', image: `/blog/og/series-${key}.png` })}
<body>
${siteHeader}
<main>
  <div class="bwrap">
    <a class="back" href="/blog">&larr; All writing</a>
    <header class="list-head">
      <p class="label">Series &middot; ${s.parts.length} parts</p>
      <h1>${esc(s.title)}</h1>
      <p class="dek">${esc(s.description)}</p>
    </header>
    <ol class="cards series-parts">
${items}
    </ol>
  </div>
</main>
${siteFooter}
</body>
</html>
`
}

// ---- share images (1200x630), drawn with satori and rasterised with resvg ----
const fontFile = (pkg, file) => readFile(path.join(ROOT, 'node_modules', '@fontsource', pkg, 'files', file))
const FONTS = []
for (const sub of ['latin', 'latin-ext', 'vietnamese']) {
  FONTS.push({ name: 'Cormorant', weight: 600, style: 'normal', data: await fontFile('cormorant-garamond', `cormorant-garamond-${sub}-600-normal.woff`) })
  for (const w of [500, 700]) FONTS.push({ name: 'Mono', weight: w, style: 'normal', data: await fontFile('jetbrains-mono', `jetbrains-mono-${sub}-${w}-normal.woff`) })
}
const h = (type, style, ...children) => ({ type, props: { style: { display: 'flex', ...style }, children: children.flat().filter((c) => c !== null && c !== false) } })

async function shareImage(file, { kicker, title, tags = [] }) {
  const size = title.length <= 45 ? 84 : title.length <= 80 ? 68 : 56
  const diamond = (px) => h('div', { width: px, height: px, background: '#F5B94A', transform: 'rotate(45deg)', boxShadow: '0 0 18px #F5B94A' })
  const perf = (edge) => h('div', { position: 'absolute', left: 0, right: 0, [edge]: 26, justifyContent: 'center', gap: 22, height: 10 }, Array.from({ length: 30 }, () => h('div', { width: 18, height: 10, borderRadius: 3, background: '#1A1D33' })))
  const tree = h('div', {
    width: 1200, height: 630, position: 'relative',
    background: '#070A12', backgroundImage: 'radial-gradient(circle at 0% 0%, rgba(245,185,74,0.20), rgba(7,10,18,0) 55%)', color: '#E8ECF5',
  },
  perf('top'),
  h('div', { position: 'absolute', left: 76, right: 76, top: 60, bottom: 130, flexDirection: 'column', justifyContent: 'center' },
    h('div', { alignItems: 'center', gap: 16, fontFamily: 'Mono', fontWeight: 700, fontSize: 22, letterSpacing: 2, color: '#F5B94A', textTransform: 'uppercase', marginBottom: 22 }, diamond(12), kicker),
    h('div', { fontFamily: 'Cormorant', fontWeight: 600, fontSize: size, lineHeight: 1.04, letterSpacing: -0.5, maxWidth: 1040 }, title)),
  h('div', { position: 'absolute', left: 76, right: 76, bottom: 62, height: 48, justifyContent: 'space-between', alignItems: 'center' },
    h('div', { alignItems: 'center', gap: 14, fontFamily: 'Cormorant', fontWeight: 600, fontSize: 34 }, diamond(14), AUTHOR),
    h('div', { gap: 10, fontFamily: 'Mono', fontWeight: 500, fontSize: 18, color: '#8E9AB3' },
      tags.slice(0, 4).map((t) => h('div', { border: '1px solid #2A2C45', borderRadius: 99, padding: '6px 14px', background: '#121425' }, t)))),
  perf('bottom'))
  const svg = await satori(tree, { width: 1200, height: 630, fonts: FONTS })
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng()
  await writeFile(path.join(OG_DIR, file), png)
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
  const urls = [`${SITE}/`, `${SITE}/blog`, ...Object.keys(SERIES).map((k) => `${SITE}/blog/series/${k}`), ...posts.map((p) => `${SITE}/blog/${p.slug}`)]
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
  const words = body.replace(/```[\s\S]*?```/g, ' ').replace(DEMO_LINE, ' ').split(/\s+/).filter(Boolean).length
  const slug = data.slug || file.replace(/\.md$/, '')
  let series = null
  if (data.series) {
    const s = SERIES[data.series]
    if (!s) throw new Error(`${file}: series "${data.series}" is not defined in blog/series.json`)
    const index = s.parts.findIndex((p) => p.slug === slug)
    if (index < 0) throw new Error(`${file}: add { "slug": "${slug}" } to the "${data.series}" parts in blog/series.json`)
    series = { key: data.series, title: s.title, parts: s.parts, index }
  }
  posts.push({
    ...data,
    series,
    slug,
    tags: Array.isArray(data.tags) ? data.tags : [],
    minutes: Math.max(1, Math.round(words / 220)),
    html: await embedDemos(html),
    toc,
  })
}
posts.sort((a, b) => b.date.localeCompare(a.date))

// A series part only links once its post is published (not a draft)
for (const s of Object.values(SERIES)) {
  for (const p of s.parts) if (p.slug && !posts.some((x) => x.slug === p.slug)) delete p.slug
}

await mkdir(OG_DIR, { recursive: true })
await mkdir(path.join(OUT_DIR, 'series'), { recursive: true })
for (const post of posts) {
  await writeFile(path.join(OUT_DIR, `${post.slug}.html`), postPage(post))
  await shareImage(`${post.slug}.png`, {
    kicker: post.series ? `${post.series.title} · Part ${post.series.index + 1}` : 'Field notes',
    title: post.title,
    tags: post.tags,
  })
}
for (const [key, s] of Object.entries(SERIES)) {
  await writeFile(path.join(OUT_DIR, 'series', `${key}.html`), seriesPage(key, s, posts))
  await shareImage(`series-${key}.png`, { kicker: `A series in ${s.parts.length} parts`, title: s.title })
}
await shareImage('index.png', { kicker: 'Writing', title: 'Field notes from building fullstack systems.', tags: ['Supabase', 'PostgreSQL', 'NextJS', 'AI'] })
await writeFile(path.join(OUT_DIR, 'index.html'), indexPage(posts))
await writeFile(path.join(OUT_DIR, 'rss.xml'), rss(posts))
await writeFile(path.join(ROOT, 'sitemap.xml'), sitemap(posts))
console.log(`Built ${posts.length} post(s): ${posts.map((p) => `/blog/${p.slug}`).join(', ')}`)
