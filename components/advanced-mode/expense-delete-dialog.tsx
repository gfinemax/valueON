"use client";

import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface DeleteRequest {
    title: string;
    description: string;
    confirm: () => void;
    blocked?: string;
}

export const ExpenseDeleteContext = createContext<((request: DeleteRequest) => void) | null>(null);

export function ExpenseDeleteProvider({ children, enabled, verify }: {
    children: ReactNode;
    enabled: boolean;
    verify: (pin: string, signal: AbortSignal) => Promise<string | null>;
}) {
    const [request, setRequest] = useState<DeleteRequest | null>(null);
    return (
        <ExpenseDeleteContext.Provider value={enabled ? setRequest : null}>
            {children}
            {enabled && request && <DeleteDialog request={request} verify={verify} close={() => setRequest(null)} />}
        </ExpenseDeleteContext.Provider>
    );
}

function DeleteDialog({ request, verify, close }: {
    request: DeleteRequest;
    verify: (pin: string, signal: AbortSignal) => Promise<string | null>;
    close: () => void;
}) {
    const [pin, setPin] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const pending = useRef<AbortController | null>(null);
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => () => pending.current?.abort(), []);

    function cancel() {
        pending.current?.abort();
        close();
    }

    async function submit() {
        if (request.blocked || pending.current || !/^[0-9]{4}$/.test(pin)) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        setError("");
        const message = await verify(pin, controller.signal);
        if (controller.signal.aborted) return;
        if (message) {
            pending.current = null;
            setBusy(false);
            setPin("");
            setError(message);
            input.current?.focus();
            return;
        }
        close();
        request.confirm();
    }

    return (
        <Dialog open onOpenChange={open => { if (!open) cancel(); }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{request.title}</DialogTitle>
                    <DialogDescription className="break-words">{request.blocked || request.description}</DialogDescription>
                </DialogHeader>
                <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
                    {!request.blocked && <label className="block text-sm font-semibold">
                        평형별 배정 관리자 PIN
                        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={4}
                            ref={input} readOnly={busy} autoFocus placeholder="숫자 4자리" className="mt-2"
                            value={pin} onChange={event => { setPin(event.target.value.replace(/[^0-9]/g, "")); setError(""); }} />
                    </label>}
                    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={cancel}>{request.blocked ? "닫기" : "취소"}</Button>
                        {!request.blocked && <Button type="submit" disabled={busy || pin.length !== 4} variant="destructive">
                            {busy ? "확인 중…" : "PIN 확인 후 삭제"}
                        </Button>}
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
