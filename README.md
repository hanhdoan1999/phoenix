# Hanh Doan, portfolio

Trang tĩnh (HTML, CSS, JS), không cần build.

## Cấu trúc
- `index.html`: toàn bộ trang (CSS và JS nằm trong file, ảnh chân dung nhúng sẵn)
- `vendor/`: Three.js r128 và GSAP 3.12.5 (đã tải về, không phụ thuộc CDN)
- `og.jpg`: ảnh xem trước khi chia sẻ link (LinkedIn, Facebook, Zalo)
- `favicon-*.png`, `apple-touch-icon.png`: biểu tượng tab và màn hình chính
- `robots.txt`, `sitemap.xml`, `vercel.json`: SEO và cấu hình Vercel

## Blog (`/blog`)
Trang blog vẫn là HTML tĩnh. Bài viết được soạn bằng Markdown rồi chuyển thành trang HTML bằng một script, sau đó commit cả file HTML. Vercel không cần bước build.

- `blog/posts/*.md`: bài viết. Đầu mỗi file có phần thông tin:
  ```
  ---
  title: Tiêu đề bài
  description: Một câu mô tả, dùng cho SEO và ảnh xem trước
  date: 2026-12-05
  tags: [Supabase, PostgreSQL]
  slug: ten-duong-dan
  series: Tên series (không bắt buộc)
  draft: true   (không bắt buộc, bỏ qua bài này khi build)
  ---
  ```
- `scripts/build-blog.mjs`: tạo `blog/<slug>.html`, `blog/index.html`, `blog/rss.xml` và cập nhật `sitemap.xml`.
- `blog/blog.css`: giao diện blog, cùng bảng màu với kiểu Film của trang chính.

Viết bài mới:
```bash
npm install          # lần đầu
# tạo blog/posts/ten-bai.md
npm run blog         # tạo lại các trang HTML
npx serve .          # xem thử tại http://localhost:3000/blog
git add . && git commit -m "Post: ..." && git push
```

## Chạy thử trên máy
```bash
npx serve .
```
Mở địa chỉ hiện ra (thường là http://localhost:3000).

## Triển khai lên Vercel
1. Tạo repo mới trên GitHub, đẩy toàn bộ thư mục này lên nhánh `main`:
   ```bash
   git init && git add . && git commit -m "Portfolio"
   git branch -M main
   git remote add origin https://github.com/<ten-ban>/hanhdoan-portfolio.git
   git push -u origin main
   ```
2. Vào https://vercel.com, đăng nhập bằng GitHub, chọn **Add New → Project**, chọn repo vừa tạo.
3. **Project Name**: `hanhdoan` (địa chỉ sẽ là `hanhdoan.vercel.app`).
   Framework Preset: **Other**. Để trống Build Command và Output Directory.
4. Bấm **Deploy**.

Trang hiện chạy ở `phoenix-teal-kappa.vercel.app`. Nếu đổi sang địa chỉ khác (ví dụ thêm tên miền ở Vercel → Settings → Domains), sửa địa chỉ trong 4 thẻ meta ở đầu `index.html`, trong `robots.txt` và hằng số `SITE` trong `scripts/build-blog.mjs`, rồi chạy `npm run blog` để tạo lại blog và `sitemap.xml`.

## Sau khi lên mạng
- Dán link vào LinkedIn Post Inspector và Facebook Sharing Debugger để làm mới ảnh xem trước.
- Mỗi lần đẩy mã lên `main`, Vercel tự đăng lại.

### Series, demos and share images

- **Series:** define a series and its parts in `blog/series.json` (parts without a `slug` show as "coming soon"). In a post, set `series: <key>` in the front matter and add the post's `slug` to that series' parts. The build adds the "Part n of m" box, previous/next links and the page `/blog/series/<key>`.
- **Interactive demos:** put a self-contained HTML fragment (markup, `<style>`, `<script>`) in `blog/demos/<name>.html`, then write `::demo[<name>]` on its own line in a post. Add `class="demo-ui"` to the interactive part and `class="demo-fallback"` to text shown when JavaScript is off; the script must add `ready` to its `.demo` container.
- **Share images:** `npm run blog` draws a 1200×630 image for every post, series and the blog index into `blog/og/` and sets `og:image` / `twitter:image`. Commit the PNGs with the pages.
