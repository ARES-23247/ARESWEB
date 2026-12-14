import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDirectory = join(projectRoot, "dist");
const outputDirectory = join(distDirectory, "prerender");
const baseUrl = "https://aresfirst.org";

/**
 * Prerendered route metadata.
 *
 * [route, pageTitle, metaDescription, noindex?, sections?]
 *
 * `sections` provides the crawlable body for the shell. Every non-home route
 * MUST carry sections: Google Search Console classified the previous shells —
 * which all reused the homepage fallback body — as soft 404s and duplicate
 * content, so each shell now serves route-unique headings, copy, and internal
 * links. React replaces this markup after hydration; it exists for crawlers
 * and no-JS visitors.
 */
export const staticPageMetadata = [
  ["/", "Home", "ARES 23247 is a West Virginia robotics team in Morgantown — the Appalachian Robotics & Engineering Society, a FIRST® Tech Challenge team building robots, technical leaders, and STEM opportunities across West Virginia."],
  ["/biobuzz/simulator", "BIOBUZZ Simulator", "Drive a BIOBUZZ robot, practice with bots, play 2v2 matches, and build autos for ARES Studio.", false, [["BIOBUZZ practice", "Drive solo, add AI teammates and opponents, or build an autonomous routine to export into ARES Studio. Enable JavaScript to use the simulator."]]],
  ["/biobuzz/score-calculator", "BIOBUZZ Score Calculator", "Calculate BIOBUZZ alliance scores, FLOWER ownership, penalties, and ranking points using the 2026–2027 Competition Manual V1.", false, [
    ["Plan a BIOBUZZ practice match", "Enter AUTO and TELEOP achievements for both alliances, build the four final FLOWER stacks, and calculate opponent foul credits and qualification ranking points. Enable JavaScript to use the calculator."],
    ["Manual V1 scoring", "Based on sections 10.5–10.6 of the 2026–2027 BIOBUZZ Competition Manual V1. Championship RP thresholds are TBA in V1; enter event-specific thresholds when announced. Practice estimates do not model cards or disqualifications."],
  ]],
  ["/buzzhex", "BUZZHEX · Connect the hive", "Play 11 × 11 Hex with yellow and black Buzzello tiles. Connect your edges with a friend or an Easy, Medium, or Hard computer opponent.", false, [["Connect your edges", "Two players take turns placing tiles on one device, or challenge an Easy, Medium, or Hard computer opponent. Connect your opposite edges to win. Find more games in the <a href=\"/arcade\">ARES Arcade</a>."]]],
  ["/arcade", "ARES Arcade", "Play BIOBUZZ Simulator, Waggle Way, BUZZHEX, BUZZLE, BUZZELLO, and Pollinator Pile-Up — original robotics simulations, hexagonal strategy, word, and physics games built by ARES 23247.", false, [
    ["Choose your next game", "Drive and test autonomous routines in the <a href=\"/biobuzz/simulator\">BIOBUZZ Simulator</a>, connect the hive in <a href=\"/buzzhex\">BUZZHEX</a>, build words in <a href=\"/buzzle\">BUZZLE</a>, claim the hexagonal board in <a href=\"/buzzello\">BUZZELLO</a>, guide the swarm in Waggle Way, or balance critters in <a href=\"/pollen\">Pollinator Pile-Up</a>."],
    ["Tools for physical play", "Check legal BUZZLE words, browse the two-letter list, and find definitions in <a href=\"/buzzle/word-tools\">BUZZLE Word Tools</a>."],
  ]],
  ["/pollen", "Pollinator Pile-Up", "Balance Appalachian critters on a flower. Play solo, pass and play on one device, or challenge Ranger Dave.", false, [
    ["Appalachian blossom balance", "Stack critters without tipping the flower. Play solo, pass and play on the same device, or challenge the local computer opponent. No sign-in is needed. Best scores stay on your device. <a href=\"/buzzle\">Play BUZZLE</a> or <a href=\"/buzzello\">play BUZZELLO</a>."],
  ]],
  ["/waggle-way", "Waggle Way · Story gardens", "Guide a hive through thirty puzzles with dances, fans and shelter leaves, or build your own local level.", true, [
    ["Guide the hive", "Try thirty puzzles across Sunny Garden, Breezy Meadow, Glasshouse, Rainy Garden and Wildflower Valley in Waggle Way, or <a href=\"/waggle-way/builder\">open the garden workshop</a> to build and test a local puzzle."],
  ]],
  ["/waggle-way/community", "Waggle Way · Community gardens", "Browse and play verified puzzles shared by the Waggle Way community.", true, [
    ["Play community gardens", "Open the shelf to explore player-made gardens and try their puzzles in your browser. You can also play the <a href=\"/waggle-way\">story gardens</a> or build your own level in the <a href=\"/waggle-way/builder\">garden workshop</a>."],
  ]],
  ["/waggle-way/builder", "Waggle Way · Garden workshop", "Build bee puzzles with guides, fans, water, shelter leaves and a player tool supply.", true, [
    ["Build a garden", "Place a hive, flowers, guides, fans, branches, water, and shelter leaves. Supply extra tools for players to place. Save gardens in this browser, export a level file, or publish verified puzzles to the community shelf. <a href=\"/waggle-way\">Play the campaign puzzles</a>."],
  ]],
  ["/about", "About Us", "Meet the students, coaches, mentors, and alumni of ARES 23247. Learn about our mission to bring robotics and STEM education to Morgantown and West Virginia.", false, [
    ["Who we are", "ARES 23247 is the Appalachian Robotics & Engineering Society, a student-led FIRST® Tech Challenge team from Morgantown, West Virginia. Students design, build, and program competition robots while coaches and mentors guide engineering, business, and outreach work. <a href=\"/seasons\">See our seasons and legacy</a> or <a href=\"/join\">apply to join</a>."],
    ["What we value", "The team emphasizes gracious professionalism, hands-on engineering, and community impact. Explore our <a href=\"/outreach\">outreach programs</a> or meet <a href=\"/robots\">the robots we have built</a>."],
  ]],
  ["/academy/playground", "Simulation Playground", "Open, run, and share ARES robotics simulations in the browser.", true, [
    ["Interactive robotics simulations", "Use the playground to open and run shared ARES robotics simulations in your browser. Enable JavaScript to interact with the simulations, or browse the lessons in <a href=\"/academy\">ARES Academy</a>."],
  ]],
  ["/brand", "Brand & Press Kit", "Official ARES 23247 brand assets, palette, typography, and boilerplate for media, sponsors, and partners.", false, [
    ["Assets and identity", "Download the official ARES 23247 logo assets and default social card, read the exact palette and typography used across this site, and use the approved boilerplate for press and sponsor materials. <a href=\"/about\">Learn about the team</a> or <a href=\"/sponsors\">become a sponsor</a>."],
  ]],
  ["/buzzello", "BUZZELLO™", "Play BUZZELLO, a local, private online, or AI-powered six-axis hexagonal strategy game from ARES 23247.", false, [
    ["Hexagonal strategy", "Play BUZZELLO on a 61-cell hexagonal board. Challenge another player on the same device, host a private online match with friends, or choose from three computer difficulty levels, with keyboard controls, move history, and undo support."],
  ]],
  ["/buzzle", "BUZZLE™ Hexagonal Word Game", "Play BUZZLE, a three-axis hexagonal word game from ARES 23247.", false, [
    ["Three-axis word strategy", "Build connected words on a 217-cell hexagonal board. BUZZLE supports two to four local players, private online matches, computer opponents, letter and word multipliers, blank tiles, exchanges, keyboard controls, and cross-words on all three axes."],
  ]],
  ["/buzzle/word-tools", "BUZZLE Word Tools", "Check legal BUZZLE words, browse the two-letter list, and look up meanings while playing the physical game.", false, [
    ["Physical play companion", "Use the same accepted word list as BUZZLE to check words and browse the complete two-letter reference. After offline setup, the checker and reference can be reopened without internet. New dictionary definitions need an internet connection. <a href=\"/buzzle\">Play BUZZLE</a>."],
  ]],
  ["/accessibility", "Accessibility & Web Standards", "How ARES 23247 reviews and improves website accessibility for students, families, and community visitors.", false, [
    ["Our commitment", "ARES 23247 works to keep this website usable with keyboards, screen readers, and mobile devices. This page explains the standards we target, the assistive technologies we test with, and how to contact the team if you encounter a barrier."],
  ]],
  ["/academy", "ARES Academy", "ARES Academy lessons and interactive simulations.", false, [
    ["Learn with ARES Academy", "ARES Academy is the team's library of interactive lessons and simulations covering robotics mechanisms, mathematics, physics, and programming. Lessons pair explanations with runnable examples built by students. Start with the <a href=\"/academy\">lesson catalog</a> or watch walkthroughs in the <a href=\"/videos\">video hub</a>."],
  ]],
  ["/blog", "Blog", "Deep technical insight, mechanical design updates, code breakdowns, and outreach reflections from ARES 23247 robotics team.", false, [
    ["Engineering notes from the team", "Students and mentors publish build updates, CAD and code breakdowns, competition retrospectives, and outreach reflections. Posts are written by the students who did the work. Subscribe via RSS or browse the <a href=\"/blog\">latest posts</a>; longer references live in the <a href=\"/docs\">ARESLib documentation</a>."],
  ]],
  ["/calendar", "Team Calendar", "Stay up to date with ARES 23247 schedules, lab practice times, outreach programs, and FTC competition events.", false, [
    ["Upcoming team events", "The team calendar lists practices, competition dates, outreach demonstrations, and community events open to visitors. Each entry shows location and timing details where they are public. To invite ARES to an event, reach out through the <a href=\"/join\">contact and join page</a>."],
  ]],
  ["/developer-api", "API Reference", "A limited reference for supported ARESWEB public endpoints.", true, [
    ["Public API reference", "Reference documentation for the supported public ARESWEB API endpoints, including response shapes and rate limits. These endpoints are intended for team tooling and integrations."],
  ]],
  ["/docs", "ARESLib Documentation", "ARESLib documentation, control loops, and API references.", false, [
    ["ARESLib documentation", "ARESLib is the team's robotics software library. These guides cover its control loops, hardware abstractions, and robotics APIs with worked examples from our competition code. For broader lessons, visit <a href=\"/academy\">ARES Academy</a>."],
  ]],
  ["/finance", "Financial Transparency Ledger", "Public financial accountability board and ledger for ARES 23247 FIRST® Tech Challenge robotics team.", false, [
    ["Public finance records", "As a community youth robotics team, ARES 23247 publishes a categorized record of income and expenses so families and sponsors can see how funds support students. Browse the <a href=\"/finance\">public ledger</a> or learn about <a href=\"/sponsors\">sponsorship</a>."],
  ]],
  ["/gallery", "Photo Gallery", "Browse published ARES 23247 build, competition, and outreach photos with verified archive metadata.", false, [
    ["Team photos", "A curated gallery of published photographs from build seasons, competitions, and community outreach. For match footage and reveal videos, visit the <a href=\"/videos\">video hub</a>."],
  ]],
  ["/join", "Join the Team", "Ready to build the future of West Virginia robotics? Apply to join ARES 23247 as a student member or a professional mentor.", false, [
    ["Join ARES 23247", "Students in grades 6–12 in and around Morgantown, West Virginia can apply to join the team — no robotics experience required. Adults can support the team as technical mentors, business mentors, or volunteers. <a href=\"/join\">Start your application</a> or read about <a href=\"/robotics-west-virginia\">robotics opportunities across West Virginia</a>."],
  ]],
  ["/leaderboard", "Team Recognition", "Learn how ARES 23247 plans to recognize teamwork, community impact, and growth without publishing unverified rankings.", false, [
    ["Team recognition", "ARES 23247 celebrates members for teamwork, community impact, technical growth, and leadership throughout the season. This page explains the recognition categories and how recipients are chosen. See the results in our <a href=\"/seasons\">season history</a>."],
  ]],
  ["/location-morgantown", "Robotics in Morgantown, West Virginia", "Meet ARES 23247, a FIRST® Tech Challenge robotics team based in Morgantown, West Virginia. Learn about the team, events, and ways to join.", false, [
    ["Robotics in Morgantown", "ARES 23247 trains in Morgantown, West Virginia and welcomes students from surrounding North Central West Virginia communities. The team competes in FIRST® Tech Challenge events across the region. <a href=\"/join\">Check joining details</a> or explore <a href=\"/robotics-west-virginia\">robotics across West Virginia</a>."],
    ["More robotics in Morgantown", "Morgantown is home to a growing robotics community. MARS — <a href=\"https://www.marsfirst.org/\">FIRST Robotics Competition Team 2614</a> at WVU — fields a high-school FRC team and mentors local FIRST LEGO League teams each fall. The <a href=\"https://www.wvrobot.org/\">West Virginia Robotics Alliance</a>, partnered with NASA's IV&V facility in Fairmont, runs REC Foundation programs statewide: the Aerial Drone Competition (the Dragonfly regional championship at Fairmont State University) and the V5 and VIQ Robotics Competitions formerly known as VEX. <a href=\"https://www.firstinspires.org/robotics/fll\">FIRST LEGO League</a> gives elementary and middle school students a research-and-build first step into robotics."],
  ]],
  ["/outreach", "Community Outreach", "Discover our mission to expand STEM accessibility across West Virginia. Read our community impact reports, hours tracked, and requested robot demonstrations.", false, [
    ["STEM outreach in our community", "The team brings robots to schools, libraries, and community events across the region to inspire younger students. Read about our programs and their measured impact, or look through the <a href=\"/gallery\">photo gallery</a> to see outreach in action."],
  ]],
  ["/privacy", "Privacy Policy", "ARES 23247 Privacy Policy. Read how we protect student information and provide optional website analytics.", false, [
    ["Privacy policy", "How ARES 23247 collects, uses, protects, and deletes information from visitors, joining applicants, and team members — including protections for student data."],
  ]],
  ["/robotics-west-virginia", "Robotics in West Virginia: Teams, Programs & How to Start", "A guide to robotics in West Virginia from ARES 23247 — FIRST programs available to West Virginia students, how to find a team near you, and how to start a new robotics team in WV.", false, [
    ["Robotics in West Virginia", "A guide from ARES 23247 to robotics opportunities across the Mountain State: FIRST program levels for every age, how to find a team near you, and how to start a new team in your community. <a href=\"/join\">Join us in Morgantown</a> or <a href=\"/location-morgantown\">learn about our hometown</a>."],
  ]],
  ["/robots", "Our Robots", "Explore the competition robots engineered by ARES 23247 for the FIRST® Tech Challenge.", false, [
    ["The ARES robot fleet", "Every season ARES 23247 designs, builds, and programs a new competition robot for the FIRST® Tech Challenge game. Browse robot specifications, design decisions, and reveal videos from current and past machines. Design notes continue in the <a href=\"/blog\">team blog</a>."],
  ]],
  ["/seasons", "Team Legacy", "A chronicle of ARES 23247's journey through FIRST® Robotics. Explore our cross-linked seasonal dossiers, robots, awards, and match history.", false, [
    ["Seasons and legacy", "Season-by-season records of ARES 23247: the games we played, the robots we built, awards and placements, and how the team grew. Start with our <a href=\"/robots\">robot fleet</a> or see who made it possible on the <a href=\"/about\">about page</a>."],
  ]],
  ["/sponsors", "Our Sponsors", "Meet the corporate and local sponsors supporting ARES 23247. Learn how your organization can partner with us to sponsor youth STEM and robotics education.", false, [
    ["Sponsors and partners", "ARES 23247 is powered by organizations and families who fund parts, tools, registration, and travel for student engineers. Meet our current sponsors and learn how sponsorship supports West Virginia STEM education. Support details are also in the <a href=\"/finance\">public finance ledger</a>."],
  ]],
  ["/store", "Team Store", "Official ARES 23247 merchandise previews and team fundraising information; online ordering is not open yet.", false, [
    ["Team merchandise preview", "Online merchandise ordering is not open yet while ARES 23247 finalizes apparel fulfillment. Supporters who want to back student parts, tools, and competition travel right now can <a href=\"/sponsors\">become a team sponsor</a>, <a href=\"/join\">contact the team</a>, or review how every dollar is used in our <a href=\"/finance\">public financial ledger</a>."],
  ]],
  ["/tech-stack", "Technical Stack & Cloud Architecture", "Explore the verified frontend, Firebase services, Cloud Functions, security controls, and testing workflow behind the ARES 23247 team portal.", false, [
    ["How this site is built", "This portal is a Vite + React application on Firebase Hosting with Cloud Functions, Firestore, and Storage — with security, accessibility, and testing gates in CI. This page documents the stack and the engineering practices behind it. Student projects like <a href=\"/academy\">ARES Academy</a> are built on the same principles."],
  ]],
  ["/terms", "Terms of Service", "ARES 23247 Terms of Service. Acceptable use, payments, and liability policies.", false, [
    ["Terms of service", "The terms governing use of the ARES 23247 website, including acceptable use, content ownership, and contact information."],
  ]],
  ["/tournaments", "Tournaments & Competition History", "Official FIRST Tech Challenge competition schedule, match records, and OPR history for ARES 23247.", false, [
    ["Competition events", "Track ARES 23247 at FIRST® Tech Challenge tournaments: competition schedules, match results, and public OPR history. Event dates also appear on the <a href=\"/calendar\">team calendar</a>."],
  ]],
  ["/videos", "Video Hub", "Watch ARES 23247 match recordings, robot reveals, team highlights, and learning guides.", false, [
    ["Team videos", "Match recordings, robot reveals, season highlights, and technical walkthroughs from ARES 23247. For step-by-step lessons, visit <a href=\"/academy\">ARES Academy</a>."],
  ]],
];

function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function outputName(route) {
  return route === "/" ? "home.html" : `${route.slice(1).replaceAll("/", "-")}.html`;
}

/** Build the crawlable body for a non-home route shell. */
function renderRouteBody(pageTitle, description, sections) {
  const parts = [`<h1>${escapeHtml(pageTitle)}</h1>`, `<p>${escapeHtml(description)}</p>`];
  for (const [heading, html] of sections ?? []) {
    parts.push(`<h2>${escapeHtml(heading)}</h2>`);
    parts.push(`<p>${html}</p>`);
  }
  parts.push('<p><a href="/">ARES 23247 — West Virginia robotics team</a></p>');
  return `<main>\n        ${parts.join("\n        ")}\n      </main>`;
}

/** Replace the app fallback inside <div id="root"> with route-unique content.
 *  The bundled entry script is injected into <head> (its position varies by
 *  build), so anchor on #root and the final </div> of the document instead. */
function replaceRootContents(shell, innerHtml) {
  const rootStart = shell.indexOf('<div id="root">');
  const bodyEnd = shell.lastIndexOf("</body>");
  if (rootStart === -1 || bodyEnd === -1) {
    throw new Error("Prerender shell is missing the #root container or body.");
  }
  const rootClose = shell.lastIndexOf("</div>", bodyEnd);
  if (rootClose < rootStart) {
    throw new Error("Prerender shell #root container is never closed.");
  }
  return `${shell.slice(0, rootStart)}<div id="root">\n      ${innerHtml}\n    ${shell.slice(rootClose)}`;
}

export function renderStaticShell(shell, [route, pageTitle, description, noindex = false, sections]) {
  const title = pageTitle === "Home"
    ? "ARES 23247 | West Virginia Robotics Team (Morgantown, WV)"
    : route === "/buzzello" ? pageTitle : `${pageTitle} | ARES 23247`;
  const canonical = `${baseUrl}${route}`;
  // Branded 1200x630 card from the CDN-cached OG renderer (keyed by title),
  // replacing the old favicon fallback.
  const ogImage = `${baseUrl}/api/og?title=${encodeURIComponent(title)}`;
  let html = shell
    .replace(/<title\b[^>]*>[^<]*<\/title>/i, `<title data-prerender-seo>${escapeHtml(title)}</title>`)
    .replace(/<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${escapeHtml(description)}" data-prerender-seo>`)
    .replace(/<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${escapeHtml(title)}" data-prerender-seo>`)
    .replace(/<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${escapeHtml(description)}" data-prerender-seo>`)
    // The Vite source shell carries the homepage canonical as its fallback;
    // every prerendered route must REPLACE it, never duplicate it.
    .replace(/<link\s+rel=["']canonical["'][^>]*>/i, "");
  // The home shell keeps the rich homepage fallback body; every other route
  // swaps in unique crawlable content so shells are not duplicates of "/".
  if (route !== "/") {
    if (!sections?.length) {
      throw new Error(`Prerender route ${route} must define body sections.`);
    }
    html = replaceRootContents(html, renderRouteBody(pageTitle, description, sections));
  }
  const tags = [
    `<link rel="canonical" href="${canonical}" data-prerender-seo>`,
    `<meta property="og:url" content="${canonical}" data-prerender-seo>`,
    `<meta property="og:image" content="${ogImage}" data-prerender-seo>`,
    `<meta property="og:image:width" content="1200" data-prerender-seo>`,
    `<meta property="og:image:height" content="630" data-prerender-seo>`,
    `<meta property="og:image:alt" content="${escapeHtml(title)}" data-prerender-seo>`,
    `<meta name="twitter:card" content="summary_large_image" data-prerender-seo>`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" data-prerender-seo>`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" data-prerender-seo>`,
    `<meta name="twitter:image" content="${ogImage}" data-prerender-seo>`,
    // Keep in sync with ORGANIZATION_SCHEMA in src/components/SEO.tsx; the
    // static copy serves crawlers and platforms that never execute the SPA.
    `<script type="application/ld+json" data-prerender-seo>${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "ARES 23247",
      url: baseUrl,
      logo: `${baseUrl}/favicon.webp`,
      description: "ARES 23247 is a FIRST Tech Challenge robotics team based in Morgantown, West Virginia.",
    })}</script>`,
    noindex ? `<meta name="robots" content="noindex, nofollow" data-prerender-seo>` : "",
  ].filter(Boolean).join("\n    ");
  const rendered = html.replace("</head>", `    ${tags}\n  </head>`);
  // A second canonical (for example from a future index.html edit) would let
  // Google consolidate every route onto "/" — fail the build instead.
  const canonicalCount = rendered.match(/<link\s+rel=["']canonical["']/gi)?.length ?? 0;
  if (canonicalCount !== 1) {
    throw new Error(`Prerender route ${route} emitted ${canonicalCount} canonical tags.`);
  }
  return rendered;
}

export function prerenderStaticRoutes() {
  const shell = readFileSync(join(distDirectory, "index.html"), "utf8");
  mkdirSync(outputDirectory, { recursive: true });
  let homeHtml = "";
  for (const metadata of staticPageMetadata) {
    const rendered = renderStaticShell(shell, metadata);
    writeFileSync(join(outputDirectory, outputName(metadata[0])), rendered, "utf8");
    if (metadata[0] === "/") {
      homeHtml = rendered;
    }
  }
  if (homeHtml) {
    // Firebase Hosting serves static dist/index.html for "/" before rewrites, so
    // mirror the enriched homepage shell directly into dist/index.html.
    writeFileSync(join(distDirectory, "index.html"), homeHtml, "utf8");
  }
  writeFileSync(
    join(distDirectory, "404.html"),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Page Not Found | ARES 23247</title></head><body><main><h1>404 — Page not found</h1><p>This ARES 23247 page does not exist.</p><p><a href="/">Return home</a></p></main></body></html>',
    "utf8",
  );
  console.log(`Prerendered ${staticPageMetadata.length} public route shells.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  prerenderStaticRoutes();
}
