import type { ReactNode } from "react";
import { DemoTag } from "./Panel";

export function PageHeader({ title, description, demo, action }: { title: string; description?: ReactNode; demo?: boolean; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {demo && <DemoTag />}
        </div>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}
