"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function HouseholdAdminPinDialog({ onUnlock, title }: { title?: string; onUnlock: (pin: string) => Promise<string | null> }) {
    return (
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
            <HouseholdAdminPinForm title={title} onUnlock={onUnlock} />
        </DialogContent>
    );
}

export function HouseholdAdminPinForm({ onUnlock, onCancel, title }: {
    title?: string;
    onUnlock: (pin: string) => Promise<string | null>;
    onCancel?: () => void;
}) {
    const [pin, setPin] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    return (
        <>
            <DialogHeader>
                <DialogTitle>{title ?? "세대수 조정 관리자 인증"}</DialogTitle>
                <DialogDescription>관리자용 4자리 숫자 PIN을 입력해 주세요.</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={async (event) => {
                event.preventDefault();
                if (submitting || pin.length !== 4) return;
                setSubmitting(true);
                setError("");
                const result = await onUnlock(pin);
                setPin("");
                setError(result ?? "");
                setSubmitting(false);
            }}>
                <label className="grid gap-1 text-sm font-medium">
                    관리자 PIN
                    <Input type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={4} pattern="[0-9]{4}"
                        className="text-center tracking-widest" aria-invalid={!!error} disabled={submitting}
                        value={pin} onChange={(event) => {
                            setPin(event.target.value.replace(/[^0-9]/g, "").slice(0, 4));
                            setError("");
                        }} />
                </label>
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
                <DialogFooter>
                    {onCancel ? (
                        <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>돌아가기</Button>
                    ) : (
                        <DialogClose asChild><Button type="button" variant="outline" disabled={submitting}>취소</Button></DialogClose>
                    )}
                    <Button type="submit" disabled={submitting || pin.length !== 4}>{submitting ? "확인 중" : "인증"}</Button>
                </DialogFooter>
            </form>
        </>
    );
}
