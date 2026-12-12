export function Logo({ className = "w-10 h-10" }: { className?: string }) {
  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden rounded-[26%] shadow-sm ring-1 ring-amber-200/50 ${className}`}
    >
      <img
        src="/assets/aistudio/IMG_20261211_131935_6f4056a4.jpg"
        alt="Mopani Singles logo"
        className="w-full h-full object-cover scale-[1.03]"
      />
    </div>
  )
}

