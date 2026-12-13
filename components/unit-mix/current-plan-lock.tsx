"use client";

import { useState } from "react";
import { LockKeyhole, LockKeyholeOpen } from "lucide-react";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { HouseholdAdminPinDialog } from "./household-admin-pin-dialog";

type Props = {
    isEditMode: boolean;
    unlocked: boolean;
    onLock: () => void;
    onUnlock: (pin: string) => Promise<string | null>;
};

export function CurrentPlanLock({ isEditMode, unlocked, onLock, onUnlock }: Props) {
    const [open, setOpen] = useState(false);
    const [checking, setChecking] = useState(false);
    const style = "inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-bold";
    if (unlocked) return (
        <button type="button" className={style + " border-amber-300 bg-amber-50 text-amber-800"} onClick={onLock}>
            <LockKeyholeOpen size={15} />현재안 다시 잠그기
        </button>
    );
    if (!isEditMode) return <span className={style}><LockKeyhole size={15} />현재안 잠김</span>;
    return (
        <Dialog open={open} onOpenChange={next => { if (!checking) setOpen(next); }}>
            <DialogTrigger asChild>
                <button type="button" className={style + " bg-slate-50 text-slate-700 hover:bg-slate-100"}>
                    <LockKeyhole size={15} />현재안 잠금 해제
                </button>
            </DialogTrigger>
            {open && <HouseholdAdminPinDialog title="분담금 현재안 잠금 해제" onUnlock={async pin => {
                setChecking(true);
                const error = await onUnlock(pin);
                setChecking(false);
                if (!error) setOpen(false);
                return error;
            }} />}
        </Dialog>
    );
}
