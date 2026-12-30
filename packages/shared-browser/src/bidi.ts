export type Letter = { at: number; level: string };

export const RIGHT_TO_LEFT = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

const MARK = "M";
const LEFT = "L";
const RIGHT = "R";
const ARABIC = "A";
const NUMBER = "E";
const ARABIC_NUMBER = "N";
const SIGN = "S";
const SEPARATOR = "C";
const UNIT = "T";
const NEUTRAL = "O";

const KINDS: [string, RegExp][] = [
    [MARK, /[\p{Mn}\p{Me}\u200b-\u200d]/u],
    [NUMBER, /[0-9\u06f0-\u06f9]/],
    [ARABIC_NUMBER, /[\u0660-\u0669\u066b\u066c]/],
    [SIGN, /[+\-\u2212]/],
    [SEPARATOR, /[,./:\u00a0\u060c]/],
    [UNIT, /[#%\u00b0\u00b1\u066a\u2030-\u2034\p{Sc}]/u],
    [ARABIC, /[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/],
    [RIGHT, RIGHT_TO_LEFT],
    [LEFT, /[\p{L}\p{Mc}\p{Nd}\p{Nl}\u200e]/u],
];

const UNICODE_RULES: Record<string, (kinds: string) => string> = {
    W1: (kinds) => kinds.replace(/[^M]M+/g, (run) => run[0].repeat(run.length)),
    W2: (kinds) => kinds.replace(/A[^LR]*/g, (run) => run.replaceAll(NUMBER, ARABIC_NUMBER)),
    W3: (kinds) => kinds.replaceAll(ARABIC, RIGHT),
    W4: (kinds) => kinds.replace(/(?<=E)[SC](?=E)/g, NUMBER).replace(/(?<=N)C(?=N)/g, ARABIC_NUMBER),
    W5: (kinds) => kinds.replace(/[ET]+/g, (run) => (run.includes(NUMBER) ? NUMBER.repeat(run.length) : run)),
    W6: (kinds) => kinds.replace(/[SCT]/g, NEUTRAL),
    W7: (kinds) => kinds.replace(/L[^R]*/g, (run) => run.replaceAll(NUMBER, LEFT)),
    N1: (kinds) =>
        kinds.replace(/O+/g, (run, index: number) => {
            const before = kinds[index - 1] === LEFT ? LEFT : RIGHT;
            const after = (kinds[index + run.length] ?? kinds[0]) === LEFT ? LEFT : RIGHT;
            return before === after ? before.repeat(run.length) : run;
        }),
    N2: (kinds) => kinds.replaceAll(NEUTRAL, kinds[0]),
};

const kindsOf = (line: string): string => {
    const seen = new Map<string, string>();
    let kinds = "";
    for (const character of line) {
        const kind = seen.get(character) ?? KINDS.find(([, pattern]) => pattern.test(character))?.[0] ?? NEUTRAL;
        seen.set(character, kind);
        kinds += kind.repeat(character.length);
    }
    return kinds;
};

export const plainLevel = (isRightToLeft: boolean): string => (isRightToLeft ? "1" : "0");

export const levelsOf = (line: string, isRightToLeft: boolean): string => {
    const plain = plainLevel(isRightToLeft);
    if (!isRightToLeft && !RIGHT_TO_LEFT.test(line)) return plain.repeat(line.length + 1);
    const start = (isRightToLeft ? RIGHT : LEFT) + kindsOf(line);
    const sides = Object.values(UNICODE_RULES).reduce((kinds, apply) => apply(kinds), start);
    const levels: Record<string, string> = { [LEFT]: isRightToLeft ? "2" : "0", [RIGHT]: "1" };
    const found = [...sides.slice(1)].map((side, at) => (line[at] === "\t" ? plain : (levels[side] ?? "2")));
    return found.join("") + (found.at(-1) ?? plain);
};

export const isMixed = (levels: string, isRightToLeft: boolean): boolean =>
    levels !== plainLevel(isRightToLeft).repeat(levels.length);

export const inVisualOrder = (letters: Letter[]): Letter[] => {
    const order = [...letters];
    for (const level of ["2", "1"]) {
        for (let from = 0; from < order.length; from += 1) {
            let to = from;
            while (to < order.length && order[to].level >= level) to += 1;
            for (let left = from, right = to - 1; left < right; left += 1, right -= 1) {
                [order[left], order[right]] = [order[right], order[left]];
            }
            from = to;
        }
    }
    return order;
};
