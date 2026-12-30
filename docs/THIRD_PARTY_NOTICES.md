# Third-party notices

| Component | Use | License |
|---|---|---|
| React, React DOM, React Router | Web UI | MIT |
| Lucide | Icons | ISC |
| Sonner, clsx | Toasts, class names | MIT |
| Pretendard (web font and `data/fonts/Pretendard-Regular.ttf`) | Korean type in the app and in filled forms | SIL Open Font License 1.1 (`data/fonts/Pretendard-LICENSE.txt`) |
| Fastify, @fastify/static, @fastify/multipart | Local server | MIT |
| Zod | Request validation | MIT |
| ExcelJS | Writing XLSX | MIT |
| SheetJS Community Edition | Reading XLS, XLSX, CSV | Apache-2.0 |
| pdf-lib, @pdf-lib/fontkit | Filling the official PDF forms | MIT |
| PDF.js (`pdfjs-dist`) | Reading PDF text | Apache-2.0 |
| Tesseract.js, tesseract.js-core | Reading photos on Linux and Windows | Apache-2.0 |
| @tesseract.js-data/kor, @tesseract.js-data/eng | Language data for Tesseract | Apache-2.0 (tessdata) / MIT (package) |
| Cheerio | Law text sync (development only) | MIT |
| Vite, Vitest, tsx, esbuild, TypeScript, Playwright | Build and test tooling | MIT / Apache-2.0 |
| krvat (`vendor/krvat`) | Building the HomeTax `.101`/`.102` file-conversion filing text from the NTS 2026-11 file specification | MIT (see `vendor/krvat/LICENSE`) |

## Official material

- `data/law-corpus.json` holds public Korean statutes from the National Law Information Center (law.go.kr), with the source URL, effective date and hash of each document.
- `data/nts-qa.json` holds public National Tax Service rulings from taxlaw.nts.go.kr.
- `data/forms/*.pdf` are the forms annexed to the Enforcement Rules of the Value-Added Tax Act and the Income Tax Act, taken unmodified from law.go.kr except that unused pages are removed.

None of these replace the official gazette or a tax professional's review.
