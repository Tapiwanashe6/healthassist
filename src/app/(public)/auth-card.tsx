export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="bg-background flex flex-1 items-start justify-center px-4 py-12 sm:items-center">
      <div className="bg-card w-full max-w-md space-y-6 rounded-2xl border p-6 shadow-sm sm:p-8">
        <div className="space-y-1.5">
          <h1 className="text-primary text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
        </div>
        {children}
        {footer && <div className="text-muted-foreground border-t pt-5 text-sm">{footer}</div>}
      </div>
    </div>
  );
}
