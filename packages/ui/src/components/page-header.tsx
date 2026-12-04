import { Fragment, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn";

export type Crumb = { label: string; href?: string };

export type PageHeaderProps = {
  title: string;
  crumbs?: Crumb[];
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function PageHeader({ title, crumbs = [], meta, actions, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex min-h-14 min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 py-2 sm:h-14 sm:flex-nowrap sm:py-0",
        className,
      )}
    >
      <div className="flex min-w-[min(360px,100%)] flex-1 flex-col sm:min-w-0">
        {crumbs.length > 0 ? (
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="m-0 flex min-w-0 list-none items-center gap-1 p-0 text-xs leading-4 text-muted-foreground">
              {crumbs.map((crumb, index) => (
                <Fragment key={`${crumb.label}-${index}`}>
                  <li className="min-w-0 truncate">
                    {crumb.href ? (
                      <a
                        href={crumb.href}
                        className="text-muted-foreground no-underline hover:text-foreground hover:underline"
                      >
                        {crumb.label}
                      </a>
                    ) : (
                      crumb.label
                    )}
                  </li>
                  <li aria-hidden className="flex shrink-0">
                    <ChevronRight className="size-3 stroke-2" />
                  </li>
                </Fragment>
              ))}
            </ol>
          </nav>
        ) : null}
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="m-0 max-w-[min(360px,100%)] min-w-0 shrink-0 truncate font-display text-[20px] leading-7 font-normal text-foreground sm:max-w-none">
            {title}
          </h1>
          {meta ? <span className="min-w-0 truncate text-xs leading-4 text-muted-foreground">{meta}</span> : null}
        </div>
      </div>
      {actions ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">{actions}</div>
      ) : null}
    </header>
  );
}
