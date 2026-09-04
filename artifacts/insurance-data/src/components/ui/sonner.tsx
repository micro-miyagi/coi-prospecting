'use client';

import { useTheme } from 'next-themes';
import { Toaster as Sonner } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = 'system' } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps['theme']}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-background group-[.toaster]:text-[#111111] group-[.toaster]:border-[#DDDDDD] group-[.toaster]:shadow-none',
          description: 'group-[.toast]:text-[#666666]',
          actionButton:
            'group-[.toast]:bg-primary group-[.toast]:text-[#FFFFFF]',
          cancelButton:
            'group-[.toast]:bg-muted group-[.toast]:text-[#666666]',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
