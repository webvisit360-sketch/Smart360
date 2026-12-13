import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { vibrate } from "@/lib/haptics"
import { Check } from "lucide-react"

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-[13px] text-[14px] font-[800] ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-[#ECF0EA] disabled:text-[#A9B2A8] btn-3d",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-[#12643D] border-[1.5px] border-transparent",
        destructive: "bg-background text-destructive border-[1.5px] border-[#F2D6D2] hover:border-[#D3DBD1]",
        outline: "border-[1.5px] border-border bg-background hover:border-[#D3DBD1] text-foreground",
        secondary: "bg-card text-foreground border-[1.5px] border-transparent",
        ghost: "hover:bg-muted hover:text-foreground active:scale-100",
        link: "text-primary underline-offset-4 hover:underline active:scale-100",
      },
      size: {
        default: "px-[17px] py-[11px] h-[40px]",
        sm: "h-[34px] px-[13px] text-[13px] rounded-[11px]",
        lg: "h-14 rounded-xl px-8 text-base",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, onClick, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    
    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      vibrate();
      if (onClick) {
        onClick(e);
      }
    };
    
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        onClick={handleClick}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

const adminButtonVariants = cva(
  "admin-ui-button inline-flex items-center justify-center whitespace-nowrap text-[14px] font-[800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347] focus-visible:ring-offset-2",
  {
    variants: {
      variant: {
        default: "admin-ui-button--default",
        destructive: "admin-ui-button--destructive",
        outline: "admin-ui-button--outline",
        secondary: "admin-ui-button--secondary",
        ghost: "admin-ui-button--ghost",
        link: "admin-ui-button--link",
      },
      size: {
        default: "h-[40px] px-[17px] py-[11px]",
        sm: "h-[34px] px-[13px] text-[13px]",
        lg: "h-12 px-7 text-[15px]",
        icon: "h-10 w-10 p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
)

export interface AdminButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof adminButtonVariants> {
  asChild?: boolean
  /** Owner (13. 12. 2026): a completed action turns the button white with a
   * check, so it is obvious the work was done. Pair with `useDoneMarker`. */
  done?: boolean
}

const AdminButton = React.forwardRef<HTMLButtonElement, AdminButtonProps>(
  ({ className, variant, size, asChild = false, onClick, done = false, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      vibrate()
      onClick?.(event)
    }
    return (
      <Comp
        className={cn(adminButtonVariants({ variant, size, className }), done && "admin-ui-button--done")}
        ref={ref}
        onClick={handleClick}
        data-done={done || undefined}
        {...props}
      >
        {done && !asChild ? (
          <>
            <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
            {children}
            <span className="sr-only"> (opravljeno)</span>
          </>
        ) : children}
      </Comp>
    )
  },
)
AdminButton.displayName = "AdminButton"

export { Button, buttonVariants, AdminButton, adminButtonVariants }
