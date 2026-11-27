/** شعار جامعة الخليل (ملف ثابت في public/) يوضع بجانب شعار EduMaster AI بالارتفاع المناسب لكل موضع. */
export default function HebronLogo({ className = "h-9 w-9" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/hebron-university-logo.png" alt="شعار جامعة الخليل" width={148} height={148} className={`${className} shrink-0 rounded-full bg-white object-contain`} data-testid="hebron-logo" />
  );
}
