// Our own drawings of the things themselves: flat shapes with light from the upper left.
const shade = { fill: '#1d150c', opacity: 0.2 };
const light = { fill: '#fff', opacity: 0.32 };

const pictures: Record<string, React.ReactNode> = {
  dallah: (<g>
    <path d="M247 176c62-22 96 22 80 82-9 35-30 62-56 82l-15-13c22-20 40-44 47-71 10-40-9-66-49-56z" fill="#8a5a17" />
    <path d="M160 214C130 190 112 150 66 138c-10-3-22 1-27 9 38 4 46 30 60 60 14 32 36 60 68 74z" fill="#c98c26" /><path d="M66 138c-10-3-22 1-27 9 20 2 32 10 41 22 3-12 0-22-14-31z" fill="#8a5a17" />
    <path d="M144 384c-46-34-52-104-6-148 20-20 26-34 20-60h84c-6 26 0 40 20 60 46 44 40 114-6 148z" fill="#d99b2b" />
    <path d="M242 176c-6 26 0 40 20 60 46 44 40 114-6 148h-50c44-40 48-110 14-148-18-20-20-36-14-60z" {...shade} />
    <path d="M132 262c-22 26-28 60-16 92 4 10 14 8 12-2-6-30-2-58 14-82 6-9-2-17-10-8z" {...light} />
    <path d="M150 176c-2-44 22-62 50-72 28 10 52 28 50 72z" fill="#d99b2b" /><path d="M250 176c2-44-22-62-50-72 14 14 24 36 22 72z" {...shade} />
    <path d="M193 106l7-56 7 56z" fill="#8a5a17" /><circle cx="200" cy="50" r="8" fill="#d99b2b" /><path d="M146 170h108v14H146z" fill="#8a5a17" /><path d="M140 380h120v14H140z" fill="#8a5a17" />
    <path d="M118 292c50 22 114 22 164 0l2 14c-52 22-116 22-168 0z" fill="#8a5a17" />
  </g>),
  finjan: (<g>
    {[[60, 210, '#fff'], [232, 210, '#fff'], [146, 116, '#fff']].map(([x, y, fill]) => (<g key={String(x)} transform={`translate(${x} ${y})`}>
      <path d="M0 0h110c0 60-14 104-34 124H34C14 104 0 60 0 0z" fill={String(fill)} /><path d="M110 0c0 60-14 104-34 124H52C78 104 86 60 86 0z" {...shade} />
      <path d="M3 30h104l-3 20H6z" fill="#24502f" /><path d="M14 40l8-8 8 8-8 8zM38 40l8-8 8 8-8 8zM62 40l8-8 8 8-8 8zM86 40l8-8 6 8-6 8z" fill="#f2b632" />
      <ellipse cx="55" cy="0" rx="55" ry="13" fill="#e9e4d8" /><ellipse cx="55" cy="2" rx="45" ry="9" fill="#b8791c" />
    </g>))}
  </g>),
  mihmas: (<g>
    <path d="M196 196L368 62c8-6 18 6 11 13L222 224z" fill="#3d3a36" /><circle cx="372" cy="70" r="13" fill="none" stroke="#3d3a36" strokeWidth="7" />
    <path d="M36 246c0 62 46 100 108 100s108-38 108-100z" fill="#3d3a36" /><path d="M252 246c0 62-46 100-108 100-6 0-12 0-18-1 50-8 84-44 84-99z" {...shade} />
    <ellipse cx="144" cy="246" rx="108" ry="36" fill="#57534d" /><ellipse cx="144" cy="250" rx="90" ry="26" fill="#2b2926" />
    {[[92, 246], [118, 238], [146, 244], [174, 240], [198, 250], [106, 260], [134, 262], [162, 260], [184, 264], [122, 250], [156, 252]].map(([x, y], i) => (<g key={`${x}`} transform={`translate(${x} ${y}) rotate(${i * 37})`}><ellipse rx="11" ry="7.5" fill={i % 3 ? '#9c6a2c' : '#c0893f'} /><path d="M-9 0c5-3 12 3 18 0" fill="none" stroke="#5b3b14" strokeWidth="1.8" /></g>))}
  </g>),
  mabkhara: (<g>
    <path d="M206 96c-26-20 12-34-6-62M232 102c20-22-10-30 8-54" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" opacity=".65" />
    <path d="M134 128h132l-22 78h-88z" fill="#8c4a26" /><path d="M266 128l-22 78h-34l16-78z" {...shade} /><path d="M150 206h100v26H150z" fill="#6d3719" /><path d="M150 232h100l26 122H124z" fill="#8c4a26" /><path d="M250 232l26 122h-50l-14-122z" {...shade} /><path d="M112 354h176v24H112z" fill="#6d3719" />
    <ellipse cx="200" cy="128" rx="66" ry="17" fill="#3a2010" /><ellipse cx="200" cy="130" rx="40" ry="9" fill="#e4572e" />
    {[142, 162, 182, 202, 222].map((x) => <path key={x} d={`M${x} 290l9-16 9 16-9 16z`} fill="#f2b632" />)}<path d="M150 150h100l-4 12h-92z" fill="#f2b632" />
  </g>),
  dates: (<g>
    <ellipse cx="200" cy="290" rx="160" ry="62" fill="#a9adb0" /><ellipse cx="200" cy="280" rx="160" ry="60" fill="#d5d8da" /><ellipse cx="200" cy="280" rx="132" ry="46" fill="#bcc0c3" />
    {[[120, 268, -20], [170, 286, 12], [226, 290, -10], [280, 270, 24], [146, 240, 30], [200, 252, -6], [252, 240, 18], [176, 212, -24], [226, 210, 10], [200, 184, 80]].map(([x, y, turn], i) => (<g key={`${x}-${y}`} transform={`translate(${x} ${y}) rotate(${turn})`}><ellipse rx="37" ry="20" fill={i % 2 ? '#a5621f' : '#8a4c17'} /><path d="M-26 9c16 10 38 9 56-3-6 11-16 14-29 14-12 0-22-4-27-11z" {...shade} /><path d="M-24-6c12-9 30-10 42-4" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".4" /></g>))}
  </g>),
  beans: (<g>
    <path d="M112 128h176l22 232c1 14-8 24-22 24H112c-14 0-23-10-22-24z" fill="#24502f" /><path d="M288 128l22 232c1 14-8 24-22 24h-44c10-4 14-12 13-24l-15-232z" {...shade} /><path d="M106 96h188v36H106z" fill="#1b3e24" /><path d="M118 108h164v6H118z" fill="#f2b632" />
    <ellipse cx="190" cy="252" rx="62" ry="78" fill="#f2b632" /><path d="M190 190c-20 22-28 42-26 62 1 24 11 42 26 60 15-18 25-36 26-60 2-20-6-40-26-62z" fill="#7a9a4a" /><path d="M190 196v110M178 212c-6 24-6 58 2 86M202 212c6 24 6 58-2 86" fill="none" stroke="#3c5a24" strokeWidth="4" strokeLinecap="round" />
  </g>),
};
export function Drawing({ of, className }: { of: string; className?: string }) {
  return <svg viewBox="0 0 400 400" className={className} aria-hidden="true">{pictures[of]}</svg>;
}
