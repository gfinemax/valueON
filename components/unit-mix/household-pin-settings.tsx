"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { householdAdminRequest, HouseholdAdminSetupError } from "@/lib/valueon-supabase";

const validPin = (value: string) => /^[0-9]{4}$/.test(value);
const statusMessages: Record<string, string> = {
    invalid: "현재 PIN이 일치하지 않습니다.",
    invalid_new_pin: "새 PIN은 숫자 4자리여야 합니다.",
    locked: "인증 시도 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.",
    setup_code_invalid: "설정 코드가 올바르지 않거나 만료되었습니다. 프로젝트 소유자에게 새 코드를 받아 주세요.",
    unchanged: "현재 PIN과 다른 PIN을 입력해 주세요.",
};
type Status = "loading" | "configured" | "unconfigured" | "updated" | "unavailable";

export function HouseholdPinSettings() {
    const [open, setOpen] = useState(false);
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
                <h3 className="text-sm font-bold text-foreground">세대수 조정 관리자 PIN</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">세대 배분을 수정할 때 사용하는 4자리 숫자입니다.</p>
            </div>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild><Button type="button" variant="outline" size="sm">PIN 설정·변경</Button></DialogTrigger>
                {open && <PinSettingsDialog />}
            </Dialog>
        </div>
    );
}

function PinSettingsDialog() {
    const [status, setStatus] = useState<Status>("loading");
    const [currentPin, setCurrentPin] = useState("");
    const [setupCode, setSetupCode] = useState("");
    const [newPin, setNewPin] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        householdAdminRequest<boolean>("pin_configured", {}, controller.signal)
            .then((configured) => {
                if (!controller.signal.aborted) setStatus(configured ? "configured" : "unconfigured");
            })
            .catch((reason: unknown) => {
                if (controller.signal.aborted) return;
                setStatus("unavailable");
                setError(reason instanceof HouseholdAdminSetupError ? reason.message : "PIN 설정 상태를 불러올 수 없습니다.");
            });
        return () => controller.abort();
    }, []);

    const configured = status === "configured";
    const showForm = configured || status === "unconfigured";
    const canSave = showForm && !saving && validPin(newPin) && newPin === confirmation
        && (configured ? validPin(currentPin) && currentPin !== newPin : /^[0-9a-f]{32}$/.test(setupCode.trim()));

    return (
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
            <DialogHeader>
                <DialogTitle>{configured ? "관리자 PIN 변경" : status === "unconfigured" ? "관리자 PIN 최초 설정" : "관리자 PIN 설정"}</DialogTitle>
                <DialogDescription>
                    {configured ? "현재 PIN을 확인한 뒤 새 4자리 PIN을 설정합니다."
                        : status === "unconfigured" ? "프로젝트 소유자가 발급한 일회용 설정 코드가 필요합니다."
                            : "세대수 조정에 사용하는 관리자 PIN입니다."}
                </DialogDescription>
            </DialogHeader>
            {status === "loading" && <p role="status" className="text-sm text-muted-foreground">PIN 설정 상태를 확인하고 있습니다.</p>}
            {status === "updated" && (
                <p role="status" className="text-sm text-emerald-700">관리자 PIN을 저장했습니다. 이제 새 PIN으로 인증할 수 있습니다.</p>
            )}
            {showForm ? (
                <form className="grid gap-3" onSubmit={async (event) => {
                    event.preventDefault();
                    if (!canSave) return;
                    setSaving(true);
                    setError("");
                    try {
                        const result = await householdAdminRequest<string>("update_pin", {
                            p_current_pin: configured ? currentPin : null,
                            p_setup_code: configured ? null : setupCode.trim(),
                            p_new_pin: newPin,
                        });
                        if (result === "ok") {
                            setCurrentPin("");
                            setSetupCode("");
                            setNewPin("");
                            setConfirmation("");
                            setStatus("updated");
                            return;
                        }
                        if (result === "already_configured") {
                            setSetupCode("");
                            setStatus("configured");
                            setError("이미 PIN이 설정되어 있습니다. 현재 PIN으로 변경할 수 있습니다.");
                            return;
                        }
                        if (result === "unconfigured") {
                            setCurrentPin("");
                            setStatus("unconfigured");
                            setError("PIN이 아직 설정되어 있지 않습니다. 일회용 설정 코드를 입력해 주세요.");
                            return;
                        }
                        setError(statusMessages[result] ?? "PIN을 저장할 수 없습니다. 다시 시도해 주세요.");
                    } catch (reason) {
                        setError(reason instanceof HouseholdAdminSetupError ? reason.message : "PIN을 저장할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.");
                    } finally {
                        setSaving(false);
                    }
                }}>
                    {configured ? (
                        <PinField label="현재 PIN" value={currentPin} disabled={saving} onChange={setCurrentPin} />
                    ) : (
                        <label className="grid gap-1 text-sm font-medium">
                            일회용 설정 코드
                            <Input type="password" autoComplete="off" autoCapitalize="none" maxLength={32} value={setupCode} disabled={saving}
                                onChange={(event) => setSetupCode(event.target.value.trim().toLowerCase())} />
                        </label>
                    )}
                    <PinField label="새 PIN" value={newPin} disabled={saving} onChange={setNewPin} />
                    <PinField label="새 PIN 확인" value={confirmation} disabled={saving} onChange={setConfirmation} />
                    {confirmation.length === 4 && newPin !== confirmation && <p className="text-sm text-destructive">새 PIN과 확인 값이 일치해야 합니다.</p>}
                    {configured && validPin(currentPin) && currentPin === newPin && <p className="text-sm text-destructive">현재 PIN과 다른 PIN을 입력해 주세요.</p>}
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <DialogClose asChild><Button type="button" variant="outline" disabled={saving}>취소</Button></DialogClose>
                        <Button type="submit" disabled={!canSave}>{saving ? "저장 중" : "PIN 저장"}</Button>
                    </DialogFooter>
                </form>
            ) : (
                <>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter><DialogClose asChild><Button type="button" variant="outline">닫기</Button></DialogClose></DialogFooter>
                </>
            )}
        </DialogContent>
    );
}

function PinField({ label, value, disabled, onChange }: {
    label: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <label className="grid gap-1 text-sm font-medium">
            {label}
            <Input type="password" inputMode="numeric" autoComplete="off" maxLength={4}
                value={value} disabled={disabled} className="text-center tracking-widest"
                onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, ""))} />
        </label>
    );
}
