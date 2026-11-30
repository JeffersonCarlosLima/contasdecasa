"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { WarrantyFilter } from "@/lib/validators/garantias";

type Value = WarrantyFilter | "todas";

export function WarrantyFilters({ filter, q }: { filter: WarrantyFilter | null; q: string }) {
  const router = useRouter();
  const [text, setText] = useState(q);

  function go(nextFilter: Value, nextQ: string) {
    const p = new URLSearchParams();
    if (nextFilter !== "todas") p.set("filtro", nextFilter);
    if (nextQ.trim()) p.set("q", nextQ.trim());
    const qs = p.toString();
    router.replace(qs ? `/garantias?${qs}` : "/garantias");
  }

  useEffect(() => {
    if (text.trim() === q.trim()) return;
    const t = setTimeout(() => go(filter ?? "todas", text), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  return (
    <div className="cc-filters" style={{ justifyContent: "space-between" }}>
      <SegmentedControl<Value>
        label="Filtrar garantias"
        value={filter ?? "todas"}
        onChange={(v) => go(v, text)}
        options={[
          { value: "todas", label: "Todas" },
          { value: "vigentes", label: "Vigentes" },
          { value: "vencendo", label: "Vencendo" },
          { value: "vencidas", label: "Vencidas" },
        ]}
      />
      <label className="cc-field" style={{ minWidth: 220, flex: "0 1 320px" }}>
        <span className="cc-sr-only">Buscar por produto ou loja</span>
        <span className="cc-input">
          <input
            className="cc-input__text"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Buscar produto ou loja"
            maxLength={80}
          />
        </span>
      </label>
    </div>
  );
}
