// Checks the deck's deal math. Run from the repo root:
//   node --no-warnings app/_board/dealmath.test.mjs
// Node 22.6 and later read the .ts file directly (types are stripped).
import { dealMath } from "./dealmath.ts";

let failed = 0;
const check = (label, got, want) => {
  if (got === want) return;
  failed += 1;
  console.error(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
};

// [typed, shown, copied]
const answers = [
  // the five from the brief
  ["640k / 6.5%", "$9.85M", "$9,846,154"],
  ["12.4m / 96 units", "$129k a unit", "$129,167"],
  ["640k / 9.85m", "6.50%", "6.50%"],
  ["1.2m * 6.5%", "$78k", "$78,000"],
  ["250000 * 1.03", "257,500", "257,500"],
  // money in, money out
  ["$250,000 * 1.03", "$257.5k", "$257,500"],
  ["250k x 1.03", "$257.5k", "$257,500"],
  ["250k × 1.03", "$257.5k", "$257,500"],
  ["640K/6.5%", "$9.85M", "$9,846,154"],
  ["$640,000 / 6.5 %", "$9.85M", "$9,846,154"],
  ["1.25mm + 250k", "$1.5M", "$1,500,000"],
  ["$999,999 + 1", "$1M", "$1,000,000"],
  ["$999,990 + 1", "$1M", "$999,991"],
  ["2b / 4", "$500M", "$500,000,000"],
  ["12.4m / 85,000 sf", "$145.88 a foot", "$145.88"],
  ["30m / 120 keys", "$250k a key", "$250,000"],
  ["18m / (60 + 60) beds", "$150k a bed", "$150,000"],
  ["12.4m / 96k sf", "$129.17 a foot", "$129.17"],
  ["100k + 5%", "$105k", "$105,000"],
  ["100k - 5%", "$95k", "$95,000"],
  ["-$5k * 2", "\u2212$10k", "-$10,000"],
  ["50 / 4", "12.5", "12.5"],
  // rates
  ["6.5% + 0.25%", "6.75%", "6.75%"],
  ["6.5% / 2", "3.25%", "3.25%"],
  ["9.85m / 640k", "15.39", "15.3906"],
  // plain numbers
  ["2 + 2", "4", "4"],
  ["(2 + 3) * 4", "20", "20"],
  ["10 / 3", "3.33", "3.3333"],
  ["= 7 * 6", "42", "42"],
  ["2x3", "6", "6"],
  ["3 - 5", "\u22122", "-2"],
];
for (const [typed, show, copy] of answers) {
  const got = dealMath(typed);
  check(`${typed} shows`, got && got.show, show);
  check(`${typed} copies`, got && got.copy, copy);
}

// math with no answer: shown, but nothing to copy, and Enter adds nothing
const stuck = dealMath("640k / 0");
check("640k / 0 is math", stuck !== null, true);
check("640k / 0 copies nothing", stuck && stuck.copy, null);

// not math: these go to the queue
const words = [
  "call 3 brokers", "", "   ", "640k", "6.5%", "$5", "-5", "hello", "Send LOI by 5", "3 x", "x 3", "2 m",
  "555-123-4567", "12/28/2026", "1,2 + 3", "5 constructor + 1", "(2 + 3", "2 + 3)", "6.5% units + 1", "$5% + 1",
  "review 12.4m / 96 units",
];
for (const typed of words) check(`${JSON.stringify(typed)} is not math`, dealMath(typed), null);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log(`deal math: ${answers.length * 2 + 2 + words.length} checks passed`);
