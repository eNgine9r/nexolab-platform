import Image from "next/image";
import type { ReactNode } from "react";

export function LoginCard({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#050e1f] bg-[radial-gradient(ellipse_65%_72%_at_50%_45%,#10284a_0%,#091a33_50%,transparent_100%)] p-5 text-white">
      <section className="relative w-full max-w-[452px] min-w-0 rounded-[28px] border border-[#274463] bg-linear-156 from-[#112644] to-[#09182e] to-70% px-6 py-8 shadow-2xl shadow-black/30 sm:px-11 sm:py-10">
        <div
          aria-hidden="true"
          className="absolute inset-x-[10%] -top-px h-px bg-linear-to-r from-transparent via-[#58d6ff]/60 to-transparent"
        />
        <div className="flex items-center justify-center gap-3 text-xl font-bold tracking-[0.15em] sm:text-[23px]">
          <Image
            src="/icon.svg"
            unoptimized
            loading="eager"
            alt=""
            width={48}
            height={48}
            className="size-10 sm:size-12"
          />
          <span>
            NEXO<span className="text-[#64cfff]">LAB</span>
          </span>
        </div>
        {children}
      </section>
    </main>
  );
}
