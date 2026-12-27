export function KashifLogo({ collapsed, subtitle }: {collapsed:boolean; subtitle:string}) {
  return (
    <div className="kBrand flex items-center gap-3 select-none">
      <div className="relative flex-shrink-0 w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400/20 via-sky-500/20 to-indigo-500/20 border border-cyan-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(6,182,212,0.22)]">
        <svg viewBox="0 0 36 36" className="w-6 h-6" fill="none">
          <circle cx="16.5" cy="16.5" r="10.5" stroke="#22D3EE" strokeWidth="1.8" strokeDasharray="3 2" opacity="0.7" />
          <circle cx="16.5" cy="16.5" r="6.5" stroke="#38BDF8" strokeWidth="1.8" />
          <circle cx="16.5" cy="16.5" r="2.3" fill="#22D3EE" />
          <path d="M16.5 6V9.5M16.5 23.5V27M6 16.5H9.5M23.5 16.5H27" stroke="#7DD3FC" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M24 24L30.5 30.5" stroke="#22D3EE" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </div>
      {!collapsed && (
        <div className="kWordmark min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-bold tracking-wider text-sm bg-gradient-to-r from-cyan-400 via-sky-300 to-indigo-400 bg-clip-text text-transparent">
              KASHIF
            </span>
            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 leading-none">
              AI
            </span>
          </div>
          <p className="text-[10px] text-slate-400 truncate mt-0.5">{subtitle}</p>
        </div>
      )}
    </div>
  );
}
