import Link from "next/link";
import { Button } from "@/components/ui";

const TABS = [
  { value: "clientes", label: "Clientes", href: "/admin/facturas" },
  { value: "proveedores", label: "Proveedores", href: "/admin/facturas/proveedores" },
] as const;

export function InvoicesTabs({ active }: { active: (typeof TABS)[number]["value"] }) {
  return (
    <nav aria-label="Tipo de factura" className="flex gap-2">
      {TABS.map((tab) => (
        <Button key={tab.value} asChild size="sm" variant={tab.value === active ? "primary" : "ghost"}>
          <Link href={tab.href} aria-current={tab.value === active ? "page" : undefined}>
            {tab.label}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
