import { useId } from 'react';

/**
 * The Manila mark: the letter M drawn as a filing cabinet, a stack of three drawers on each leg. The same drawing as the
 * app icon (apps/web/icons/icon.svg), drawn inline so it also works in the single-file demo. Decorative: the name is always
 * written beside it, so it is hidden from screen readers.
 */
export function Logo({ size = 28 }: { size?: number }) {
  const clip = `logo-m-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg className="logo" role="img" aria-hidden="true" focusable="false" viewBox="0 0 512 512" width={size} height={size}>
      <defs>
        <clipPath id={clip}>
          <path d="M96 408V104h78l82 132 82-132h78v304h-80V248l-80 124-80-124v160z" />
        </clipPath>
      </defs>
      <rect width="512" height="512" rx="96" fill="#2F363C" />
      <g transform="translate(256 256) scale(0.85) translate(-256 -256)">
        <g clipPath={`url(#${clip})`}>
          <rect width="512" height="512" fill="#EBD59C" />
          <rect y="104" width="512" height="10" fill="#E3C87F" />
          <rect x="96" y="202" width="80" height="6" fill="#2F363C" />
          <rect x="336" y="202" width="80" height="6" fill="#2F363C" />
          <rect x="96" y="304" width="80" height="6" fill="#2F363C" />
          <rect x="336" y="304" width="80" height="6" fill="#2F363C" />
        </g>
        <g fill="#2F363C">
          <rect x="114" y="146" width="44" height="10" rx="5" />
          <rect x="354" y="146" width="44" height="10" rx="5" />
          <rect x="114" y="248" width="44" height="10" rx="5" />
          <rect x="354" y="248" width="44" height="10" rx="5" />
          <rect x="114" y="350" width="44" height="10" rx="5" />
          <rect x="354" y="350" width="44" height="10" rx="5" />
        </g>
        <g fill="none" stroke="#2F363C" strokeWidth="3">
          <rect x="124" y="124" width="24" height="14" />
          <rect x="364" y="124" width="24" height="14" />
          <rect x="124" y="226" width="24" height="14" />
          <rect x="364" y="226" width="24" height="14" />
          <rect x="124" y="328" width="24" height="14" />
          <rect x="364" y="328" width="24" height="14" />
        </g>
      </g>
    </svg>
  );
}
