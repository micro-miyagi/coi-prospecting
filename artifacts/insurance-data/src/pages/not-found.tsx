import { Card, CardContent } from '@/components/ui/card';

export default function NotFound() {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[#FFFFFF] px-4">
      <Card className="w-full max-w-md border-[#DDDDDD] bg-[#FFFFFF] shadow-none">
        <CardContent className="pt-6">
          <h1 className="font-sans text-[24px] font-semibold text-[#111111]">
            404 Page Not Found
          </h1>

          <p className="mt-4 font-sans text-[14px] text-[#666666]">
            Did you forget to add the page to the router?
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
