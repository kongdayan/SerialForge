import * as React from 'react';
import { cn } from '../../lib/utils';

export type SliderProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

export const Slider = React.forwardRef<HTMLInputElement, SliderProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="range"
    className={cn('sf-slider flex-1 min-w-[40px] cursor-pointer', className)}
    {...props}
  />
));
Slider.displayName = 'Slider';
