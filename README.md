# playground.nabi-lang.org

[![CI](https://github.com/nabi-lang/playground.nabi-lang.org/actions/workflows/ci.yml/badge.svg)](https://github.com/nabi-lang/playground.nabi-lang.org/actions/workflows/ci.yml) [![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](LICENSE-MIT)

*Clear rules, free as a butterfly.*

Source for https://playground.nabi-lang.org, the browser playground for Nabi. The page sends source to this server, which compiles it with `nabic --target=wasm32-unknown-unknown` and returns the module; the page runs it in a Web Worker. The server is written in Nabi.

- Programs are one file or more (up to 16, 64 KiB in all): `main.nabi`, and the modules it loads with `mod util;`, each a tab in the editor (+ adds one; names are lowercase, at most one directory, as `util.nabi` or `util/math.nabi`). They run with no files, network, or threads (those calls fail with `Unsupported`), and stop after 10 seconds. Standard input is the text in the Input box above the output. They may use the official packages the server has prebuilt (`json::parse(s)`, `stats::mean(xs)`, `plot::line(x, y)`; see `PLAY_PACKAGES`), and `display(x)` shows a value by its picture: a plot's SVG (or a PNG) is drawn in the output, as in a notebook.
- The worker runs the program with nabi.mjs's `app.run()`: where the browser has JSPI (`WebAssembly.Suspending`), the program runs on the worker's event loop, so a sleep waits on a timer instead of spinning, and `std::js::call(name, arg)` can call the worker's `echo` (gives `arg` back) and `language` (`navigator.language`); any other name is `NotFound`. `std::js::fetch` always fails (`no network in the playground`), so a shared program cannot use this site's API as its visitor. Without JSPI the program runs in one call as before and `std::js` is `Unsupported`. Either way Stop and the time limit end the worker.
- The page is in English at `/`, in Korean at `/ko`, in Simplified Chinese at `/zh-hans` and in Traditional Chinese (as written in Taiwan) at `/zh-hant`, each with its share pages and examples (`/zh-hans/p/<id>`, `/zh-hant#example=<name>`): `src/lang.nabi` translates the markup, `static/ui/text.ts` holds the script's words (CodeMirror's own among them), and the language menu lists all four, keeping the address's `#fragment`. The Chinese text follows the docs' glossary (`docs/i18n/glossary-zh.md` in nabi-lang/docs); the name Nabi Playground stays in English there. The docs' Korean pages link their Run buttons to `/ko`, and the kit's footer links each language's page.
- The page keeps the visitor's code in the browser's `localStorage` (edits to each example too, until Reset example). The server keeps source only when Share asks it to: `POST /api/share` stores it under `PLAY_SHARES` as `<id>.nabi`, the id being the first 50 bits of its SHA-256 in base32, and `/p/<id>` opens the page with it. A stored file is never rewritten, compiled or run by the server. When the server cannot store it, Share puts the deflated source in the link's `#code=` fragment instead (`#src=`, plain base64url, in browsers without deflate-raw).
- An example has its own address, `/#example=<name>` (its file name in `static/examples/`, without `.nabi`). A link's or a share's address lasts until the first edit; then the address goes back to `/`. The picker leaves out an example that uses a package the server does not have (`PLAY_DEPS`, `PLAY_PACKAGES`).
- Under Programs from nabi/examples, the picker also has the example packages of nabi-lang/nabi that run in the browser (args-derive, game-loop, orbit, curve-fit, mandelbrot), each one program of its `src/` files (see Examples from nabi). nabi's examples/README.md links each to its `/#example=<name>`.
- A program travels as one text: `main.nabi`'s code, then each other file after a `-- util.nabi --` line. A one-file program is its code as before, so old `/p/<id>` and `#code=` links open unchanged; share links and `#code=` links keep every file.
- The toolchain picker (shown when the server has more than one, `PLAY_TOOLCHAINS`) picks the release that compiles and runs the program, and whose language server checks it, among the installed releases of the current series (`0.2.3`, `0.2.2`, ...; an older series is never offered, as its programs read differently); the newest is the default. A link keeps a choice other than the default as `&toolchain=0.2.2`; a release the server no longer has falls back to the newest.
- The tabs over the output show the compiler's stages for the program as it is: expanded source, macro expansions, HIR, MIR, the wasm's assembly and its listing (`POST /api/emit`), at the level and toolchain picked.
- Compiled modules are cached by SHA-256 of toolchain, packages, level and source.
- The editor is [CodeMirror 6](https://codemirror.net/) with Nabi's highlighting, folding and indentation, nabic's diagnostics, and diagnostics as you type, completion, hover and go-to-definition from the language server `nabils`, the release's build for the browser, run in a Web Worker on the page (see Editor). No code goes to the server for them.
- `/embed` is the playground for an iframe on another site (see Embedding).

## Run it locally

Needs a Nabi toolchain with the `wasm32-unknown-unknown` runtime (release archives ship it; from source, `targets/build.sh wasm32-unknown-unknown`), the [web kit](https://github.com/nabi-lang/web) submodule at `web/`, and, for the editor's language server, the release's `nabils-<version>-wasm32.tar.gz` unpacked (`PLAY_NABILS_WASM`; without it the editor goes without):

```bash
git clone --recurse-submodules https://github.com/nabi-lang/playground.nabi-lang.org.git
cd playground.nabi-lang.org      # or, in a clone made without it: git submodule update --init
nabi build
PLAY_NABIC=~/.nabi/toolchains/<version>-aarch64-apple-darwin/bin/nabic \
  PLAY_NABILS_WASM=nabils-<version>-wasm32 ./target/debug/nabi_playground
# http://127.0.0.1:8405
```

Without `PLAY_WRAP` the server only listens on loopback: an unsandboxed nabic could be made to read the machine's files.

## Scripts

The page scripts are TypeScript and TSX: each file directly in `static/` is a page script, `static/ui/*.tsx` are the Preact components they render into the server's markup, and the kit's `web/js/*.ts` come along. `npm ci`, then `npm run build` bundles each page script to the `.js` beside it with esbuild (`web/tools/build.ts`: types erased, JSX for Preact, imports bundled, minified), and `npm run check` type-checks everything with `tsc`. Run the build before `nabi build`: the kit's scripts are built into the program and the site serves the rest. The `.js` files are build output and not checked in.

## Editor

`static/editor/` is the editor, CodeMirror 6 bundled into `play.js` (its packages pinned in package.json):

- `view.ts` puts it together and gives `play.tsx` a small `Editor` to drive (load a text, replace it as one undoable edit, go to a line, show diagnostics, read-only while the first code loads). CodeMirror's own keymaps stand: Ctrl/⌘+F finds and replaces, Ctrl/⌘+/ toggles `//` comments, Ctrl/⌘+D, Ctrl/⌘+Alt+Up/Down, Alt-drag and Ctrl/⌘-click away from a name make more cursors, Ctrl+Shift+[ and ] (⌘+Alt+[ and ] on a Mac) fold and unfold, Ctrl/⌘+Enter runs. Tab indents; Escape, then Tab, leaves the editor (CodeMirror's tab focus mode), so the keyboard is never trapped.
- `syntax.ts`: highlighting, folding by indentation, and indentation itself (four spaces, one more after an opening bracket, one less before a closing one).
- `lint.tsx`: nabic's diagnostics as CodeMirror lint diagnostics: the wavy underline and its tooltip, the marked line numbers, the panel Ctrl/⌘+Shift+M opens (a list screen readers read) and F8 to step through them. An edit clears them; a `util.nabi:L:C` in the output opens that tab and puts the caret there.
- `lsp.ts` and `transport.ts`: completion (as a name is typed, after `.` and `::`, and on Ctrl+Space), hover (after 400 ms) and the definition (F12, or Ctrl/⌘-click on a name) from `nabils`, and its diagnostics a moment after each edit, shown as nabic's are (lint.tsx; the count beside the caret follows them). The server is the release's `nabils.wasm` and `nabils.mjs` (`lsp/nabils_wasm` in nabi-lang/nabi), loaded from `/toolchains/<id>/` into a Worker (`static/nabils.ts`, `static/core/ls.ts`) once the page has loaded, or, in `/embed`, once the editor is first focused, so a docs page with many embeds loads none until one is used. The worker keeps the program's files open in nabils' file system in memory (`/play/<n>/`), sends only what changed, and, for each package the program names, fetches its sources (`/toolchains/<id>/packages/<name>.json`, with what it imports) and mounts it. A request waits 3 s for its answer; a server that crashes is started again, at most three times; another toolchain gets its own. `npm test` runs `static/core/*.test.ts`, with nabils itself when `NABILS_WASM` names a `nabils.wasm`.
- `style.ts`: the page's CSP allows no inline `<style>`, which is where CodeMirror puts its base styles; they go into `play.css`'s own stylesheet instead, ahead of its rules, so `play.css` styles the editor with the site's tokens in both themes.

The scripts weigh, gzipped: `play.js` 147 KB (before CodeMirror, 16 KB), `highlight.js` 21 KB plus its wasm, loaded after the page, `run.js` 1 KB, `nabils.js` 2 KB plus `nabils.wasm`, 3.6 MB (cached a year by its version), loaded after the page.

### Highlighting

The editor highlights with nabi-syntax's tree-sitter grammar and highlight queries, as the editors do: `static/ts/` holds the grammar built to wasm, `highlights.scm` and web-tree-sitter's own wasm (its version pinned in package.json), all served from this site. `static/highlight.ts` loads them after the page and re-parses only what each edit changed; captures map to nabi-syntax's classes (`k t s n c a m`), one per UTF-16 unit, which CodeMirror's positions count too, so the editor and the docs agree. Until it loads, or if it cannot, the editor keeps its small lexer (`static/editor/syntax.ts`).

The grammar is pinned to the nabi-syntax commit in `nabi-syntax.rev`. Change it in nabi-syntax, then sync (needs the tree-sitter CLI):

```bash
node scripts/sync-grammar.mjs                # build at the pinned commit
node scripts/sync-grammar.mjs --from ../nabi-syntax   # from a checkout, pinning its HEAD
node scripts/sync-grammar.mjs --check        # fail if static/ts/ differs
```

## Examples from nabi

`scripts/sync-examples.ts` copies the example packages listed in it from nabi's `examples/` into `static/examples/`, at the ref (a release tag or a commit) in `nabi-examples.rev`: `src/main.nabi`, then each other module after a `-- path --` line, leaving out the `#[cfg(test)]` modules (`tests.nabi`, `benches.nabi`). Change them in nabi, then sync:

```bash
node scripts/sync-examples.ts                       # copy at the pinned ref
node scripts/sync-examples.ts --from ../nabi        # from a checkout, pinning its HEAD
node scripts/sync-examples.ts --check               # fail if static/examples/ differs
```

A new one also needs its labels in `static/ui/text.ts` and its place in `PROGRAMS` in `static/play.tsx`.

## Web kit

`web/` is [nabi-lang/web](https://github.com/nabi-lang/web), pinned to a commit. The server builds its `web` library in (`Dep::path("web/nabi")`): HTTP, the canonical-address 301s, and the kit's files, served at `/nabi.css`, `/theme.js`, `/logo.svg`, the icons and `/site.webmanifest`. The webfonts are files, not built in: `/fonts/...` comes from `web/assets/fonts` relative to the working directory (a day, with an ETag), so a deploy ships that directory beside `static/`. `static/index.html` and `static/404.html` hold `<!--web:fonts-->` (the font preloads), `<!--web:icons-->`, `<!--web:wordmark-->`, `<!--web:theme-button-->`, `<!--web:main-nav-->`, `<!--web:credits-->`, `<!--web:social-->`, `<!--web:legal-->`, `<!--web:theme-seg-->` and `<!--web:not-found-->`, which the server fills from the kit's markup (the main nav every Nabi site shares, licence and credit, social links, legal links and theme switch go in the header and its menu, in the page's language (`web::lang::Lang`); the 404 body is the one every Nabi site shares). Move to a newer kit with:

```bash
git submodule update --remote web
nabi build && nabi test
git commit -am "chore: bump the web kit"
```

## Link previews

`static/index.html` points og:image and twitter:image at `og.png?v=dev`; the server puts the first 10 hex digits of og.png's SHA-256 (hashed at start) in place of `dev`, so a new image is a new URL. Pages name their stylesheets and scripts the same way (`/play.js?v=<first 10 hex digits of its SHA-256>`, filled in per request). A file asked for by its current `?v=` is cached for a year (`immutable`); a page for five minutes; anything else is revalidated each time. Every file answer carries an ETag of its content and answers `If-None-Match` with 304. When only a page's text changes, the cached card stays: re-scrape it with the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/), the [LinkedIn Post Inspector](https://www.linkedin.com/post-inspector/) or Kakao's [sharing debugger](https://developers.kakao.com/tool/debugger/sharing) (clear the cache); X has no tool and refreshes in about 7 days.

## Search engines

Each page says its language in `<meta http-equiv="Content-Language">` (`zh-CN`, `zh-TW` for Chinese; `src/lang.nabi`) for Baidu and Bing, and the Chinese titles say in Chinese what the page is. `static/sitemap.xml` lists the four pages, each naming the others (`xhtml:link`, `x-default` on the English one), as their hreflang links do; `/p/<id>` pages are noindex.

The search consoles verify the host by a `<meta>` tag on its home page. Their codes go in `verify.nabion`, a tag name to the code of the console's "HTML tag" method; the server builds the file in and puts the tags on every page, at `<!--play:verify-->` in `static/index.html`. Empty, no tags.

```nabion
{
    "google-site-verification": "<Google Search Console code>",
    "msvalidate.01": "<Bing Webmaster Tools code>",
    "naver-site-verification": "<Naver Search Advisor code>",
    "baidu-site-verification": "<Baidu Ziyuan code>",
    "yandex-verification": "<Yandex Webmaster code>",
}
```

A name not in the list stops the server at start (`web::seo::VERIFY`). The change reaches the live site with the next deploy; then press Verify in the console, and submit `https://playground.nabi-lang.org/sitemap.xml` there.

## Settings

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `PLAY_ADDR` | `127.0.0.1:8405` | Where to listen |
| `PLAY_NABIC` | `nabic` | The compiler (the toolchain's own `bin/nabic`, not the proxy) |
| `PLAY_NABI` | the `nabi` beside `PLAY_NABIC` | Runs `fmt` for `/api/fmt` |
| `PLAY_NABILS_WASM` | `<nabic dir>/../lib/nabi/nabils-wasm32` | The language server for the page: a directory with the release's `nabils.wasm` and `nabils.mjs` (`nabils-<version>-wasm32.tar.gz`, unpacked); without them the editor has no diagnostics as you type, completion, hover or definitions |
| `PLAY_PACKAGE_SOURCES` | `<nabic dir>/../lib/nabi/packages` | The official packages the toolchain carries (`index`, `src/<archive>/`), whose sources the page's language server loads for the packages programs may use |
| `PLAY_MJS` | `<nabic dir>/../lib/nabi/targets/wasm32-unknown-unknown/nabi.mjs` | JS host served at `/nabi.mjs` |
| `PLAY_SITE` | `../nabi-lang.org/static` | Fallback for static files in neither `static/` nor the kit |
| `PLAY_WRAP` | (none) | Sandbox command nabic and nabi run under (see Deploy) |
| `PLAY_WORK` | `<temp>/nabi-playground` | Job directories and module cache |
| `PLAY_JOBS` | the CPU count | Compiles at a time |
| `PLAY_QUEUE` | `10` | Seconds a compile waits for a turn when all are busy (at most four times `PLAY_JOBS` wait); then 503 with `Retry-After` |
| `PLAY_TIMEOUT` | `20` | Seconds a compile may take; then the tool is killed and `PLAY_WRAP --kill` runs in its job directory |
| `PLAY_DEPS` | (none) | The prebuilt packages, as nabic sees the path: `<PLAY_DEPS>/debug/deps/<name>.nabihir` for -O0, `release/` for -O2 (`scripts/warm.sh`); unset, programs use no packages |
| `PLAY_PACKAGES` | `<PLAY_DEPS>/packages` (warm.sh writes it), else `json,linalg,autodiff,special,specfun=special,signal,units,stats,csv,csvio=csv,table,plot,ode,optimize,interpolate,spatial` | The packages under `PLAY_DEPS`, each after the ones it depends on; `alias=name` is `name` under another name (`stats` imports `special` as `specfun`, `table` imports `csv` as `csvio`). A program that names one gets them all as `--extern`; the page's note lists them, linked to the registry |
| `PLAY_RATE` | `30` | Compiles a minute per client (an IPv4 address, or an IPv6 /64) |
| `PLAY_SHARES` | `<PLAY_WORK>/shares` | Stored share links; must be writable and should outlive restarts |
| `PLAY_SHARE_RATE` | `10` | Share links a minute per client |
| `PLAY_SHARE_MAX` | `100000` | Share links kept; past it new ones are refused (Share falls back to `#code=`) |
| `PLAY_TAKEDOWN` | `<PLAY_SHARES>/takedown` | Share links taken down, one a line (see Takedowns) |
| `PLAY_LSP_RATE` | `60` | `/api/toolchains` requests a minute per client |
| `PLAY_TOOLCHAINS` | (none) | A `.nabion` list of toolchains the page may pick, each `{ "nabic": "<toolchain>/bin/nabic" }` with, as needed, `nabi`, `mjs`, `nabils_wasm`, `sources`, `deps`, `packages` and `image` (`PLAY_IMAGE` for docker-sandbox.sh); releases of one series (`0.2.3`, `0.2.2`: another series, or a release twice, stops the server), the newest the default. Set, it takes the place of `PLAY_NABIC`, `PLAY_NABI`, `PLAY_MJS`, `PLAY_NABILS_WASM`, `PLAY_PACKAGE_SOURCES`, `PLAY_DEPS` and `PLAY_PACKAGES` |
| `PLAY_CLIENT_HEADER` | (none) | The header a trusted proxy puts the client address in (`cf-connecting-ip`, `x-forwarded-for`); unset, the TCP peer is the client |

The compile API is `POST /api/compile?opt=0` (or `opt=2`) (body: the program as UTF-8, one file or several as above, max 16 files and 64 KiB; a bad file name, a name twice or a first file other than `main.nabi` is 400) returning `application/wasm`, or nabic's diagnostics as text with an `X-Nabi-Diagnostics: 1` header (both 200; 4xx/5xx only for the request itself). `POST /api/emit?kind=mir&opt=0` takes the same body and returns what `nabic --emit=<kind>` writes (`source`, `expansions`, `hir`, `mir`, `asm` or `listing`), as text, cut at 1 MiB and cached like a module, or the diagnostics the same way; it shares the compile rate limit and slots. `POST /api/fmt` takes the same body and returns it as `nabi fmt` lays it out (run in a job directory under `PLAY_WRAP`, like a build, stopped after 5 s), or its diagnostics the same way. `POST /api/share` takes the same body and returns the short link's id (`GET /api/share/<id>` gives the source back, `/p/<id>` the page); see `src/main.nabi`. `GET /api/toolchains` lists the toolchains (`{"default": "0.2.3", "toolchains": [{"id", "release", "packages"}]}`, `PLAY_LSP_RATE` a minute), and `GET /toolchains/<id>/nabi.mjs` serves each one's runner, `/toolchains/<id>/nabils.wasm` and `nabils.mjs` its language server, and `/toolchains/<id>/packages/<name>.json` the sources of a package its programs may use (`{"name", "version", "root", "deps": [[as, package], ..], "files": {"src/lib.nabi": "..", ..}}`, its `src/**.nabi` only, at most 512 files and 4 MiB; 404 for any other package; built once and kept in memory); each is kept a year when asked for at the page's `?v=`. An id is a release (`0.2.3`); a series (`0.2`) names its newest. Compile, emit and fmt take `&toolchain=<id>` (400 naming the ids for an unknown one). `GET /api/health` answers `ok` and the server's state (see Operations). Other paths answer 404 with `static/404.html`.

A module answer names its cache key in `X-Nabi-Module` (64 hex digits). `GET /api/wasm/<key>` gives that module back while the cache holds it, with `Cache-Control: public, max-age=31536000, immutable`, so the browser and the CDN keep it: the page uses it when it knows the key (a Run of code it has run before, and a `/p/<id>` page, which names the keys the cache has for its code in `data-wasm0`/`data-wasm2`), and asks for a compile when it gets a 404.

## Deploy (Linux)

nabic can read any file it reaches at compile time, so a sandbox is what keeps the machine's files out of reach. Pick one for `PLAY_WRAP`.

The toolchain is read-only inside either sandbox, so warm it first: `scripts/warm.sh <toolchain> [<out> [<package sources>]]` builds the standard library's stages, and the function cache's code a hello reaches, for wasm32 at -O0 and -O2 into the toolchain's own nabic cache (`lib/nabi-cache`), which nabic then reads as is. With `<out>` it prebuilds the packages programs may use into `<out>/wasm32-unknown-unknown` and writes their `--extern` list to its `packages` file: the official packages a release toolchain carries (`lib/nabi/packages`), offline, as many as `PLAY_ALLOW` names (default json, toml, regex, linalg, autodiff, special, signal, units, stats, csv, table, plot, ode, optimize, interpolate, sparse, spatial, yaml, compress, uuid, log), or every package in `<package sources>` (one directory each, for a toolchain built from source). A cold hello world costs nabic about 6.7 G instructions; with the warm cache about 1.3 G.

- Docker (recommended): `scripts/docker-sandbox.sh` runs each compile (and each `nabi fmt`) in a throwaway container (`play-<job>`) with the job directory as the only writable mount (at its own path), no network, read-only root, cgroup memory/CPU/process caps, a CPU-time ulimit, and the tool under `timeout` inside. After a timeout the server runs `docker-sandbox.sh --kill`, which removes the container: killing the docker client alone leaves it running. Build the image from an unpacked Linux release archive, which carries the official packages; `scripts/Dockerfile` runs `warm.sh` while it builds, without the network:

```sh
mkdir ctx && cp scripts/warm.sh ctx/
tar -xJf nabi-<version>-x86_64-unknown-linux-gnu.tar.xz -C ctx
docker build -t nabi-playground:current \
  --build-arg TOOLCHAIN=nabi-<version>-x86_64-unknown-linux-gnu \
  -f scripts/Dockerfile ctx
docker run --rm --entrypoint cat nabi-playground:current /opt/nabi-play/target/wasm32-unknown-unknown/packages
```

Run the server with `PLAY_DEPS=/opt/nabi-play/target/wasm32-unknown-unknown` and `PLAY_PACKAGES` set to the list the last command prints (the server cannot read the image's file). Tune with `PLAY_IMAGE`, `PLAY_MEM` (default `4g`), `PLAY_CPUS` (default `2`), `PLAY_PIDS` (default `128`); the service user must run `docker`. Put a TLS reverse proxy in front and set `PLAY_CLIENT_HEADER` to the header it adds, or every client shares the proxy's rate limit.

The editor's language server runs in the visitor's browser, not here: the server only serves the release's `nabils-<version>-wasm32.tar.gz`, unpacked as `lib/nabi/nabils-wasm32/` in the toolchain (or where `PLAY_NABILS_WASM` says), and the sources of the official packages the toolchain carries. Nothing of it runs on the server, so it needs no sandbox; `/api/health` says `nabils wasm`, or `nabils none` without it.

- bubblewrap (lighter, no daemon): `scripts/sandbox.sh` runs each compile under bwrap with only the job directory writable, no network, and prlimit caps (address space, CPU time, file size). Real memory and the process count need a cgroup: when the service user has a systemd user manager (`loginctl enable-linger <user>`, and the unit sets `XDG_RUNTIME_DIR=/run/user/<uid>`, which the server passes to the script), each run gets its own transient scope, `systemd-run --user --scope -p MemoryMax=$PLAY_MEM -p MemorySwapMax=0 -p TasksMax=$PLAY_PIDS` (defaults `4G` and `128`), so a run past its memory is killed alone; `PLAY_WRAP --check` (and so `/api/health`) fails when the manager is there but cannot make a scope. Without one, or with `PLAY_SCOPE=off`, only the prlimit caps hold: run the service with `MemoryMax=6G` and `TasksMax=` in its unit then. Run `scripts/warm.sh <toolchain> <out>` before the service starts, and point `PLAY_DEPS` at `<out>/wasm32-unknown-unknown`, which `sandbox.sh` binds read-only beside the toolchain.

## Operations

- Health: `GET /api/health` answers 200 and `ok`, then one `key value` a line: `nabic` (the release), `run true`, `sandbox` (`ok`, or `none` without `PLAY_WRAP`), `packages` and `toolchains` (their ids). It answers 503 and one line saying why when pages cannot run programs (no nabi.mjs, for any toolchain) or the sandbox fails `PLAY_WRAP --check` (`docker-sandbox.sh`: Docker answers and `PLAY_IMAGE` is there; `sandbox.sh`: bwrap can make a sandbox). The check is cached for 30 s and stopped after 5 s, so frequent probes cost little. It runs no compile and shows no counters.
- Uptime: `scripts/probe.sh [<base url>]` checks the page, `/api/health` and a real compile of hello world (a wasm module must come back), prints one line, and exits 1 with what failed on stderr. Run it every minute from outside the host (cron, or any monitor that runs a command or checks an HTTP answer), and alert on two failures in a row; the same program each time comes from the module cache, so a probe costs no nabic run after the first. Probe the other sites beside it: `/` of nabi-lang.org, a docs page, and a registry API GET.
- Logs: one line a request on stderr, `<method> <path> <status> <bytes>B <ms>ms`, plus CSP reports (`csp: ...`) and notes at start; run under systemd, they go to the journal (`journalctl -u <service>`). Ship them with whatever the host already uses; 503s (`busy`) and 504s (timeouts) in a row mean `PLAY_JOBS` is too low for the traffic.
- Capacity: with the warm cache a hello compiles in about 0.3 s on an idle machine (1.5 s on a busy 8-core one under bwrap), a program using packages in 2-4 s; each compile holds one of `PLAY_JOBS` slots, and a request waits up to `PLAY_QUEUE` seconds for one before a 503 with `Retry-After`, which the page honours: it says the server is busy and asks again after the delay, doubling, three times.
- Job directories: each build and format has its own under `<PLAY_WORK>/jobs`, removed when it ends. At start the server removes the ones a killed server left there (`<pid>-<n>`, and `lsp-<pid>-<n>` from servers that ran nabils themselves; on Linux not those of a pid still running, so two servers may share `PLAY_WORK`).
- Cache: compiled modules live in `<PLAY_WORK>/cache`, at most 256; past that the least recently used quarter goes. Share links in `PLAY_SHARES` are never evicted; back that directory up.

### Takedowns

A shared link is taken down by adding its id (or its `/p/<id>` link) to the `PLAY_TAKEDOWN` file, one a line; blank lines and `#` comments are skipped. The server looks at the file's size and time every 2 s and reads it again when they change, so no restart is needed. A taken-down share answers 410: `/p/<id>` with a short page saying so, `/api/share/<id>` in plain text, and sharing the same code again gets no short link. The stored file stays where it is, for the record; delete it from `PLAY_SHARES` as well to remove the code from the server for good.

Requests to take a link down (code that is not the sharer's to share, personal data, abuse) go to privacy@nabi-lang.org with the link; the page that replaces a removed share names that address.

### The share cap

`PLAY_SHARE_MAX` (100,000) is a hard cap today: past it new links are refused and Share falls back to `#code=` links. The plan, for when the cap comes near, is to keep links people still open and let the rest go:

1. Record each share's last visit: on `GET /p/<id>` or `/api/share/<id>`, set the stored file's modification time to now, at most once a day per file (the content is never rewritten, so its time is free to mean "last visited"; creation sets it too).
2. When a new share would pass the cap, evict the oldest-visited shares beyond it, in a batch (the oldest 1% or so), as the module cache does, so eviction is rare and cheap. Their links answer 404 like any unknown id.
3. Never evict a share visited in the last 90 days, or one listed in a `keep` file beside the takedown list; if nothing can go, refuse as today.
4. Say so on the page: the note under the output would read that short links unused for a long time may expire, and `#code=` links never do.

## Embedding

`/embed` (and `/ko/embed`, `/zh-hans/embed`, `/zh-hant/embed`) is the editor, Run and the output, with no header, for an `<iframe>` on any site (`frame-ancestors *`; the full page keeps refusing frames). It keeps nothing in the visitor's browser; "Open in the playground" takes the program as it is to the full page in a new tab. The language server (diagnostics as you type, completion, hover) starts when its editor is first focused, so a page with many embeds downloads `nabils.wasm` only once one is used, and then once for all of them (the browser caches it). The program comes from the address:

- `/embed/p/<id>`: a share link's program;
- `/embed#code=<deflated>` (or `#src=`): the program in the link, as Share makes it;
- `/embed#example=<name>`: an example; with none of these, hello world.

and the fragment may add `&opt=2`, `&toolchain=0.2.2`, and `&run=1` to run it at once:

```html
<iframe src="https://playground.nabi-lang.org/embed/p/<id>#run=1"
        title="Nabi Playground" width="100%" height="360"
        style="border: 1px solid #ddd; border-radius: 8px"
        loading="lazy"></iframe>
```

## Layout

| File | Contents |
|---|---|
| `src/main.nabi` | Settings, compile, format and language API (job dir, sandbox, time limit, cache, rate limit), modules by key, share links and takedowns, health, static files, the kit's files and markup, the 404 page |
| `src/sources.nabi` | The official packages' sources as JSON bundles, for the page's language server |
| `src/files.nabi` | A program's files in one text: names, split and join |
| `verify.nabion` | The search consoles' verification codes (Search engines) |
| `src/lang.nabi` | The translated pages: `/ko`, `/zh-hans` and `/zh-hant` addresses, the language menu, and the markup's words in each language |
| `static/` | `index.html`, `embed.html` and `embed.tsx` (`/embed`), `404.html`, `play.tsx`, `core/` (what both pages share: files, links, toolchains, the runner, the output), its editor (`editor/`, see Editor) and its `ui/*.tsx` components (`ui/text.ts`: the script's words in English, Korean and both Chinese variants), `highlight.ts` (tree-sitter), `run.ts` (the worker), `play.css`, `examples/*.nabi`, `og.png` |
| `web/` | the web kit (submodule): `nabi.css`, `theme.js`, the marks and icons, and the `web` library (HTTP, addresses) |
| `scripts/og.html` | Source of `static/og.png` |
| `scripts/` | `Dockerfile` + `docker-sandbox.sh` (recommended), `sandbox.sh` (bubblewrap, with a systemd scope when it can), `warm.sh` (the toolchain's cache and the prebuilt packages), `probe.sh` (an uptime probe) |
