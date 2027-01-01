export class Absence {
  told = false;
  private readonly endings: Array<() => void> = [];

  constructor(
    readonly since: number,
    readonly reason: string,
  ) {}

  after(delayMs: number, act: () => void): void {
    const timer = setTimeout(act, Math.max(0, delayMs));
    this.untilItEnds(() => clearTimeout(timer));
  }

  untilItEnds(ending: () => void): void {
    this.endings.push(ending);
  }

  end(): void {
    for (const ending of this.endings.splice(0)) ending();
  }
}
