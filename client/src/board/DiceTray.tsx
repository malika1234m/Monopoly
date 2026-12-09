import type { DiceRoll } from '@monopoly/engine';

const FACES = [
  { value: 1, rotation: 'rotateY(0deg)', rest: 'rotateY(0deg)', pips: [4] },
  { value: 2, rotation: 'rotateY(90deg)', rest: 'rotateY(-90deg)', pips: [0, 8] },
  { value: 3, rotation: 'rotateX(90deg)', rest: 'rotateX(-90deg)', pips: [0, 4, 8] },
  { value: 4, rotation: 'rotateX(-90deg)', rest: 'rotateX(90deg)', pips: [0, 2, 6, 8] },
  { value: 5, rotation: 'rotateY(-90deg)', rest: 'rotateY(90deg)', pips: [0, 2, 4, 6, 8] },
  { value: 6, rotation: 'rotateY(180deg)', rest: 'rotateY(-180deg)', pips: [0, 2, 3, 5, 6, 8] },
];

function Die({ value }: { value: number | undefined }) {
  const resultFace = FACES.find((face) => face.value === value);

  return (
    <span className="table-die" data-value={value}>
      <span className="table-die-tumble">
        <span className="table-die-tilt">
          <span className="table-die-cube" style={{ transform: resultFace?.rest }}>
            {FACES.map((face) => (
              <span
                key={face.value}
                className="table-die-face"
                style={{ transform: `${face.rotation} translateZ(calc(var(--die-size) / 2))` }}
              >
                {face.pips.map((pip) => (
                  <span
                    key={pip}
                    className="table-die-pip"
                    style={{ gridRow: Math.floor(pip / 3) + 1, gridColumn: (pip % 3) + 1 }}
                  />
                ))}
              </span>
            ))}
          </span>
        </span>
      </span>
    </span>
  );
}

interface DiceTrayProps {
  roll: DiceRoll | null;
  animationId?: string;
  canRoll: boolean;
  rollPending: boolean;
  inDetention: boolean;
  onRoll: () => void;
}

export function DiceTray({ roll, animationId, canRoll, rollPending, inDetention, onRoll }: DiceTrayProps) {
  const label = inDetention ? 'Roll for doubles' : 'Roll dice';

  return (
    <div className="table-dice-tray">
      <button
        type="button"
        className="table-dice-button"
        onClick={onRoll}
        disabled={!canRoll || rollPending}
        aria-label={label}
        aria-describedby={roll ? 'table-dice-result' : undefined}
        data-testid="board-roll-dice"
      >
        {/* Restart the visual tumble for each roll without replacing the button. */}
        <span
          key={animationId ?? 'rest'}
          className="table-dice-pair"
          data-tumble={Boolean(animationId)}
          data-idle={!roll}
          aria-hidden="true"
        >
          <Die value={roll?.die1} />
          <Die value={roll?.die2} />
        </span>
        {(canRoll || rollPending) && (
          <span className="table-dice-caption" aria-hidden="true">
            {rollPending ? 'Rolling…' : label}
          </span>
        )}
      </button>
      <span
        id="table-dice-result"
        role="status"
        className={roll ? 'table-dice-result' : 'sr-only'}
        data-testid="board-dice-result"
      >
        {roll && `Rolled ${roll.die1} + ${roll.die2} = ${roll.total}${roll.isDoubles ? ' · Doubles' : ''}`}
      </span>
    </div>
  );
}
