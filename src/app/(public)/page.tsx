import Link from "next/link";
import { ClipboardCheck, ShieldCheck, Stethoscope } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";

export default async function LandingPage() {
  const t = await getTranslations();
  const features = [
    {
      icon: ClipboardCheck,
      title: t("landing.featurePrepareTitle"),
      body: t("landing.featurePrepareBody"),
    },
    {
      icon: ShieldCheck,
      title: t("landing.featureControlTitle"),
      body: t("landing.featureControlBody"),
    },
    {
      icon: Stethoscope,
      title: t("landing.featureClinicianTitle"),
      body: t("landing.featureClinicianBody"),
    },
  ];

  return (
    <>
      <section className="mx-auto w-full max-w-6xl px-4 pt-16 pb-12 sm:px-6 sm:pt-24">
        <p className="text-brand-blue mb-4 text-sm font-semibold tracking-wide uppercase">
          {t("landing.eyebrow")}
        </p>
        <h1 className="text-primary max-w-3xl text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
          {t("landing.title")}
        </h1>
        <p className="text-muted-foreground mt-6 max-w-2xl text-lg">{t("landing.subtitle")}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg" className="h-12 px-6 text-base">
            <Link href="/register">{t("common.getStarted")}</Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="h-12 px-6 text-base">
            <Link href="/login">{t("common.signIn")}</Link>
          </Button>
        </div>
      </section>
      <section className="bg-background border-t">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-14 sm:px-6 md:grid-cols-3">
          {features.map(({ icon: Icon, title, body }) => (
            <div key={title} className="bg-card space-y-3 rounded-xl border p-6">
              <span className="bg-secondary text-primary flex size-10 items-center justify-center rounded-lg">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <h2 className="text-primary font-semibold">{title}</h2>
              <p className="text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
