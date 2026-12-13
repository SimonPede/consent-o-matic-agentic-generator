import subprocess

#Grace period between SIGTERM and SIGKILL when a Node.js tool script times out.
#Puppeteer launches Chrome in its own process group (detached on Linux) and only closes it
#when the Node.js process receives SIGTERM (handleSIGTERM). A direct SIGKILL, as done by
#subprocess.run on a timeout, leaves Chrome running as an orphan.
TERMINATE_GRACE_SECONDS = 10

def run_node_script(cmd: list[str], timeout: float, input: str | None = None) -> subprocess.CompletedProcess:
    """Runs a Node.js tool script like subprocess.run(capture_output=True, text=True), but stops it gracefully on a timeout.

    On a timeout the script first receives SIGTERM, so Puppeteer can close its Chrome instance,
    and only receives SIGKILL if it is still alive after TERMINATE_GRACE_SECONDS.

    Args:
        cmd: The command, e.g. ["node", script_path, url].
        timeout: Timeout in seconds, same meaning as in subprocess.run.
        input: Optional text passed to stdin (e.g. the rule JSON for test_rule.js).

    Returns:
        subprocess.CompletedProcess with returncode, stdout and stderr.

    Raises:
        subprocess.TimeoutExpired: if the timeout was reached (same as subprocess.run), with the
            output collected so far in .stdout/.output and .stderr.
    """
    stdin = subprocess.PIPE if input is not None else None
    with subprocess.Popen(cmd, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as process:
        try:
            stdout, stderr = process.communicate(input=input, timeout=timeout)
        except subprocess.TimeoutExpired:
            process.terminate()
            try:
                stdout, stderr = process.communicate(timeout=TERMINATE_GRACE_SECONDS)
            except subprocess.TimeoutExpired:
                process.kill()
                stdout, stderr = process.communicate()
            raise subprocess.TimeoutExpired(cmd, timeout, output=stdout, stderr=stderr)
        except BaseException:
            #e.g. KeyboardInterrupt: do not leave the script running (same as subprocess.run)
            process.kill()
            raise
        return subprocess.CompletedProcess(cmd, process.returncode, stdout, stderr)
