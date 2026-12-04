#!/usr/bin/env python3
"""PreToolUse safety guard for Antigravity.

Enforces:
1. Hard-denies any file/path argument (including run_command/run_workflow Cwd) outside the workspace.
2. Hard-denies any command or task input that invokes `git`.
3. Forces explicit user confirmation (`force_ask`) for every other command, task input, or workflow run.
4. Forces explicit user confirmation (`force_ask`) for any file-modifying tool.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import sys
from pathlib import Path
from typing import Any

FILE_MUTATION_TOOLS = {
    "write_file",
    "edit_file",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
    "delete_file",
    "create_file",
    "patch_file",
    "apply_patch",
    "move_file",
    "rename_file",
    "notebook_edit",
}

COMMAND_TOOLS = {
    "run_command",
}

WORKFLOW_TOOLS = {
    "run_workflow",
}

INPUT_INJECTION_TOOLS = {
    "send_command_input",
}

NORMALIZED_PATH_ARG_KEYS = {
    "path",
    "paths",
    "filepath",
    "filepaths",
    "targetfile",
    "targetpath",
    "targetdirectory",
    "absolutepath",
    "directorypath",
    "directory",
    "searchpath",
    "searchdirectory",
    "cwd",
    "workingdirectory",
    "workdir",
    "scriptpath",
    "destination",
    "destinationpath",
    "source",
    "sourcepath",
}

SHELL_WRAPPERS = {"sh", "bash", "zsh", "dash", "ksh", "fish"}
TRANSPARENT_WRAPPERS = {
    "env",
    "command",
    "builtin",
    "exec",
    "nohup",
    "time",
    "nice",
    "timeout",
    "sudo",
    "doas",
    "xargs",
}
COMMAND_SEPARATORS = {";", "&", "&&", "|", "||", "(", ")", "{", "}", "\n"}
REDIRECTION_OPS = {"<", ">", ">>", "<<", "<<<", "<&", ">&", "<>", ">|"}
ENV_ASSIGNMENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=.*$")
FD_PREFIX_RE = re.compile(r"^\d+$")
BACKTICK_RE = re.compile(r"`([^`]+)`")


def emit(decision: str, reason: str | None = None) -> None:
    response: dict[str, str] = {"decision": decision}
    if reason:
        response["reason"] = reason
    sys.stdout.write(json.dumps(response))
    sys.stdout.flush()


def _normalize_key(key: str) -> str:
    return key.lower().replace("_", "").replace("-", "")


def _resolve_path(raw: str) -> Path:
    return Path(os.path.expanduser(raw.strip())).resolve()


def get_workspace_roots(payload: dict[str, Any]) -> list[Path]:
    roots: list[Path] = []
    raw_workspaces = payload.get("workspacePaths")
    if isinstance(raw_workspaces, list):
        for raw in raw_workspaces:
            if isinstance(raw, str) and raw.strip():
                roots.append(_resolve_path(raw))
    if not roots:
        cwd = payload.get("cwd")
        if isinstance(cwd, str) and cwd.strip():
            roots.append(_resolve_path(cwd))
    return roots


def get_base_dir(payload: dict[str, Any], roots: list[Path]) -> Path:
    cwd = payload.get("cwd")
    if isinstance(cwd, str) and cwd.strip():
        return _resolve_path(cwd)
    return roots[0]


def _base_command_name(token: str) -> str:
    cleaned = re.sub(r"[\"'\\]", "", token).strip().lower()
    if not cleaned:
        return ""
    return cleaned.rsplit("/", 1)[-1]


def _is_git_token(token: str) -> bool:
    cleaned = re.sub(r"[\"'\\]", "", token).strip().lower()
    if not cleaned:
        return False
    if cleaned == "git" or cleaned.endswith("/git"):
        return True
    parts = [part for part in re.split(r"[\${},]+", cleaned) if part]
    if parts and (parts[0] == "git" or parts[0].endswith("/git")):
        return True
    return False


def _extract_dollar_substitutions(text: str) -> list[str]:
    """Extract inner commands from $(...) substitutions."""
    results: list[str] = []
    idx = 0
    length = len(text)
    while idx < length - 1:
        if text[idx] == "$" and text[idx + 1] == "(":
            depth = 1
            start = idx + 2
            pos = start
            while pos < length and depth > 0:
                ch = text[pos]
                if ch == "\\":
                    pos += 2
                    continue
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                pos += 1
            if depth == 0:
                results.append(text[start : pos - 1])
                idx = pos
            else:
                results.append(text[start:])
                break
        else:
            idx += 1
    return results


def _contains_git_fallback(command_line: str) -> bool:
    tokens = re.split(r"[\s;&|()`<>\{\}\$\n\r]+", command_line)
    for token in tokens:
        if _is_git_token(token):
            return True
    return False


def _is_shell_c_flag(token: str) -> bool:
    return (
        token.startswith("-")
        and not token.startswith("--")
        and "c" in token[1:]
    )


def _check_segment_for_git(segment: list[str], depth: int) -> bool:
    if not segment:
        return False

    idx = 0
    length = len(segment)

    while idx < length:
        tok = segment[idx]

        # Skip redirections (e.g. `>/dev/null git status` or `2>&1 git status`)
        if tok in REDIRECTION_OPS:
            idx += 2
            continue
        if (
            FD_PREFIX_RE.match(tok)
            and idx + 1 < length
            and segment[idx + 1] in REDIRECTION_OPS
        ):
            idx += 3
            continue

        # Skip leading environment variable assignments (e.g. `FOO=1 git status`)
        if ENV_ASSIGNMENT_RE.match(tok):
            idx += 1
            continue

        # First real command token reached
        if _is_git_token(tok):
            return True

        cmd_name = _base_command_name(tok)

        # `eval "git status"`
        if cmd_name == "eval":
            rest = " ".join(segment[idx + 1 :])
            return bool(rest and contains_git_command(rest, _depth=depth + 1))

        # `sh -c "git status"`, `bash -lc 'git diff'`, etc.
        if cmd_name in SHELL_WRAPPERS:
            j = idx + 1
            while j < length:
                if _is_shell_c_flag(segment[j]) and j + 1 < length:
                    if contains_git_command(segment[j + 1], _depth=depth + 1):
                        return True
                    j += 2
                else:
                    j += 1
            return False

        # Transparent wrappers (`env`, `sudo`, `timeout`, `xargs`, etc.)
        if cmd_name in TRANSPARENT_WRAPPERS:
            rest = segment[idx + 1 :]
            for k, sub in enumerate(rest):
                if _is_git_token(sub):
                    return True
                sub_name = _base_command_name(sub)
                if sub_name == "eval" or sub_name in SHELL_WRAPPERS:
                    if _check_segment_for_git(rest[k:], depth + 1):
                        return True
            return False

        # Commands like `find . -exec git status \;`
        for k in range(idx + 1, length):
            if segment[k] in {"-exec", "-execdir"} and k + 1 < length:
                if _check_segment_for_git(segment[k + 1 :], depth + 1):
                    return True

        return False

    return False


def contains_git_command(command_line: str, _depth: int = 0) -> bool:
    if not command_line or not command_line.strip():
        return False
    if _depth > 5:
        return _contains_git_fallback(command_line)

    # Check backtick command substitutions first
    for inner in BACKTICK_RE.findall(command_line):
        if contains_git_command(inner, _depth=_depth + 1):
            return True

    # Check $(...) command substitutions (including those inside double quotes)
    for inner in _extract_dollar_substitutions(command_line):
        if contains_git_command(inner, _depth=_depth + 1):
            return True

    try:
        lexer = shlex.shlex(command_line, posix=True, punctuation_chars=True)
        lexer.whitespace_split = False
        tokens = list(lexer)
    except ValueError:
        return _contains_git_fallback(command_line)

    segments: list[list[str]] = []
    current: list[str] = []
    for tok in tokens:
        if tok in COMMAND_SEPARATORS:
            if current:
                segments.append(current)
                current = []
        else:
            current.append(tok)
    if current:
        segments.append(current)

    for segment in segments:
        if _check_segment_for_git(segment, _depth):
            return True

    return False


def is_within_workspace(
    raw_path: str, roots: list[Path], base_dir: Path
) -> bool:
    cleaned = raw_path.strip()
    if not cleaned:
        return True
    expanded = os.path.expanduser(cleaned)
    candidate = Path(expanded)
    if not candidate.is_absolute():
        candidate = base_dir / candidate
    resolved = candidate.resolve()
    return any(resolved == root or root in resolved.parents for root in roots)


def extract_path_values(obj: Any) -> list[str]:
    """Recursively collect string path values under any key matching NORMALIZED_PATH_ARG_KEYS."""
    paths: list[str] = []
    if isinstance(obj, dict):
        for key, value in obj.items():
            if isinstance(key, str) and _normalize_key(key) in NORMALIZED_PATH_ARG_KEYS:
                if isinstance(value, str) and value.strip():
                    paths.append(value.strip())
                elif isinstance(value, list):
                    for item in value:
                        if isinstance(item, str) and item.strip():
                            paths.append(item.strip())
                        elif isinstance(item, (dict, list)):
                            paths.extend(extract_path_values(item))
                elif isinstance(value, dict):
                    paths.extend(extract_path_values(value))
            elif isinstance(value, (dict, list)):
                paths.extend(extract_path_values(value))
    elif isinstance(obj, list):
        for item in obj:
            paths.extend(extract_path_values(item))
    return paths


def _extract_command_string(args: dict[str, Any]) -> str:
    for key in ("CommandLine", "commandLine", "command_line", "command", "cmd"):
        value = args.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def _extract_input_string(args: dict[str, Any]) -> str:
    for key in ("Input", "input"):
        value = args.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def _evaluate(payload: dict[str, Any]) -> tuple[str, str | None]:
    tool_call = payload.get("toolCall")
    if not isinstance(tool_call, dict):
        return (
            "force_ask",
            "Safety guard received unexpected toolCall payload; requesting confirmation.",
        )

    tool_name = str(tool_call.get("name") or "").strip().lower()
    args = tool_call.get("args")
    if args is None:
        args = {}
    elif not isinstance(args, dict):
        return (
            "force_ask",
            "Safety guard received non-object tool args; requesting confirmation.",
        )

    roots = get_workspace_roots(payload)
    if not roots:
        return (
            "force_ask",
            "Safety guard could not determine workspace root; requesting confirmation.",
        )
    base_dir = get_base_dir(payload, roots)

    # 1. Enforce workspace boundary for ALL tools (including Cwd / ScriptPath)
    for path_val in extract_path_values(args):
        if not is_within_workspace(path_val, roots, base_dir):
            return (
                "deny",
                f"Blocked by project safety rules: path '{path_val}' is outside the project directory.",
            )

    # 2. Enforce command rules
    if tool_name in COMMAND_TOOLS:
        cmd = _extract_command_string(args)
        if contains_git_command(cmd):
            return (
                "deny",
                "Blocked by project safety rules: git commands are strictly forbidden.",
            )
        return (
            "force_ask",
            "Project safety rules require explicit user permission before running any command.",
        )

    # 3. Enforce input injection rules (e.g., sending commands to a running shell task)
    is_task_input = (
        tool_name == "manage_task"
        and str(args.get("Action") or args.get("action") or "").strip().lower()
        == "send_input"
    )
    if tool_name in INPUT_INJECTION_TOOLS or is_task_input:
        user_input = _extract_input_string(args)
        if contains_git_command(user_input):
            return (
                "deny",
                "Blocked by project safety rules: git commands are strictly forbidden.",
            )
        return (
            "force_ask",
            "Project safety rules require explicit user permission before sending input to a running command.",
        )

    # 4. Enforce workflow script confirmation (arbitrary Python/tool orchestration)
    if tool_name in WORKFLOW_TOOLS:
        return (
            "force_ask",
            "Project safety rules require explicit user permission before running any workflow script.",
        )

    # 5. Enforce file mutation confirmation
    if tool_name in FILE_MUTATION_TOOLS:
        return (
            "force_ask",
            "Project safety rules require explicit user permission before changing any file.",
        )

    return ("allow", None)


def main() -> None:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        emit(
            "force_ask",
            "Safety guard could not parse hook payload; requesting confirmation.",
        )
        return

    if not isinstance(payload, dict):
        emit(
            "force_ask",
            "Safety guard received non-object hook payload; requesting confirmation.",
        )
        return

    try:
        decision, reason = _evaluate(payload)
    except Exception:
        emit(
            "force_ask",
            "Safety guard encountered an error evaluating tool call; requesting confirmation.",
        )
        return

    emit(decision, reason)


if __name__ == "__main__":
    main()
