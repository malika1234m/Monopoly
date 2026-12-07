import type { TokenId } from '@boulevard/engine';

export function BoulevardLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={compact ? 30 : 36}
        height={compact ? 30 : 36}
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="36"
          height="36"
          rx="9"
          fill="#10201E"
          stroke="#D4A853"
          strokeWidth="2"
        />
        <path
          d="M11 28V12H21.5C24.5 12 26.5 13.7 26.5 16.3C26.5 18.1 25.4 19.4 23.8 19.9C25.9 20.4 27.4 22 27.4 24.1C27.4 26.7 25.1 28 21.8 28H11Z"
          stroke="#E5BE6F"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M15.5 16.2H20.8C21.9 16.2 22.5 16.7 22.5 17.5C22.5 18.3 21.9 18.8 20.8 18.8H15.5V16.2Z" fill="#D4A853" />
        <path d="M15.5 21.7H21.2C22.5 21.7 23.2 22.3 23.2 23.2C23.2 24.1 22.5 24.7 21.2 24.7H15.5V21.7Z" fill="#D4A853" />
        <circle cx="31" cy="10" r="2.2" fill="#34D399" />
      </svg>
      <div className="flex flex-col leading-none">
        <span className="font-display text-lg font-bold tracking-wider text-ivory-50">
          BOULEVARD
        </span>
        {!compact && (
          <span className="text-[10px] font-medium uppercase tracking-[0.22em] text-brass-400">
            Global Estates
          </span>
        )}
      </div>
    </div>
  );
}

export function TokenIcon({
  token,
  color = '#D4A853',
  size = 24,
  className = '',
}: {
  token: TokenId | string;
  color?: string;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-label={`${token} token`}
    >
      <circle cx="16" cy="16" r="14" fill="#0B1615" stroke={color} strokeWidth="2.4" />
      <circle cx="16" cy="16" r="11" fill={color} fillOpacity="0.18" />
      {token === 'compass' && (
        <>
          <polygon points="16,6 19.2,16 16,26 12.8,16" fill={color} />
          <polygon points="6,16 16,13.5 26,16 16,18.5" fill={color} fillOpacity="0.7" />
          <circle cx="16" cy="16" r="2" fill="#0B1615" />
        </>
      )}
      {token === 'crown' && (
        <path
          d="M8 22L9.5 12L14 16L16 10L18 16L22.5 12L24 22H8Z"
          fill={color}
          stroke="#0B1615"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      )}
      {token === 'anchor' && (
        <path
          d="M16 8V23M12 12H20M10 18C10 21.5 12.7 24 16 24C19.3 24 22 21.5 22 18M16 8C17.1 8 18 7.1 18 6"
          stroke={color}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {token === 'falcon' && (
        <path
          d="M7 18C10 12 14 10 24 9C21 13 21 16 23 20C18 19 14 20 11 23L13 18H7Z"
          fill={color}
        />
      )}
      {token === 'zeppelin' && (
        <>
          <ellipse cx="16" cy="14" rx="8.5" ry="4.5" fill={color} />
          <rect x="13" y="19" width="6" height="2.8" rx="1" fill={color} />
          <path d="M14 18.5V19.5M18 18.5V19.5" stroke={color} strokeWidth="1.4" />
        </>
      )}
      {token === 'keystone' && (
        <path d="M9 10H23L20.5 23H11.5L9 10Z" fill={color} stroke="#0B1615" strokeWidth="1" />
      )}
      {token === 'diamond' && (
        <polygon points="16,6 24,14 16,26 8,14" fill={color} />
      )}
      {token === 'locomotive' && (
        <>
          <rect x="9" y="11" width="14" height="9" rx="2" fill={color} />
          <circle cx="12" cy="22" r="2" fill={color} />
          <circle cx="20" cy="22" r="2" fill={color} />
          <rect x="18" y="8" width="3" height="3" fill={color} />
        </>
      )}
    </svg>
  );
}
