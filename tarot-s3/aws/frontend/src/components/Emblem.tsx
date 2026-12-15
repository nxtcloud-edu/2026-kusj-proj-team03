/** 티어 엠블럼(원본 common.js의 emblem()과 같은 모양). */
export function Emblem({ color, index }: { color: string; index: number }) {
  return (
    <svg viewBox="0 0 100 94" aria-hidden="true" className="mx-auto h-28 w-28">
      <g stroke={color} strokeWidth="1.2" fill={color} fillOpacity=".13">
        <path d="M50 5 80 21 76 57 50 89 24 57 20 21Z" />
        <path d={`M21 28 ${Math.max(2, 13 - index * 2)} 13 12 49 26 65M79 28 ${Math.min(98, 87 + index * 2)} 13 88 49 74 65`} />
        <path d="M50 12 70 26 67 53 50 75 33 53 30 26Z" />
      </g>
      <path d="M50 22 68 46 50 69 32 46Z" fill={color} />
      <path d="M50 22V46H32Z" fill="#fff" opacity=".4" />
      <path d="M50 46H68L50 69Z" fill="#000" opacity=".25" />
      {index >= 3 && <circle cx="50" cy="46" r="6" fill="#23222d" stroke={color} />}
    </svg>
  );
}
