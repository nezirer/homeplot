"""Renders a built model GLB to one PNG with four views (3/4 left and right, front, side) in headless Chrome, so an AI
model job can compare its model with the reference photos. Optional: no Chrome (or HOMEPLOT_CHROME=off) = no render,
and the job keeps its first build. The page is ai/render.html with the GLB inlined (a file:// page in a throwaway
folder; three.js comes from the same CDN as the app)."""
import base64
import os
import pathlib
import shutil
import signal
import subprocess
import tempfile
import time

from . import sandbox

HERE = os.path.dirname(os.path.abspath(__file__))
MAC_APPS = ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')
# shortcut: a blank page (three.js not loaded, WebGL failed) compresses to a few KB, a drawn model to 100 KB+; decode the
# PNG and look at its pixels if a real render ever comes out under this
MIN_PNG = 15000
ENV = sandbox.BASE_ENV + ('HOME', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy')  # the page loads three.js from the CDN


def chrome():
    """The browser to render with, or None. HOMEPLOT_CHROME = a path, or 'off'."""
    o = os.environ.get('HOMEPLOT_CHROME')
    if o:
        return None if o == 'off' else (o if os.access(o, os.X_OK) else None)
    for p in MAC_APPS:
        if os.access(p, os.X_OK):
            return p
    for n in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'):
        p = shutil.which(n)
        if p:
            return p
    return None


def render(glb, out, timeout=90, cancelled=lambda: False):
    """Writes the four-view PNG of `glb` (bytes) to `out`. Returns None on success, else the reason (a short text).
    `cancelled()` is polled: a cancel stops Chrome at once (its whole process group)."""
    exe = chrome()
    if not exe:
        return 'no Chrome / Chromium found'
    with open(os.path.join(HERE, 'render.html'), encoding='utf-8') as f:
        page = f.read().replace("atob('__GLB__')", "atob('" + base64.b64encode(glb).decode('ascii') + "')")
    tmp = os.path.realpath(tempfile.mkdtemp(prefix='homeplot-render-'))
    try:
        html, png = os.path.join(tmp, 'render.html'), os.path.join(tmp, 'render.png')
        with open(html, 'w', encoding='utf-8') as f:
            f.write(page)
        # swiftshader: WebGL without a GPU; the virtual time budget waits for the CDN modules and the draw
        args = [exe, '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars',
                '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
                '--window-size=1600,1200', '--virtual-time-budget=30000', '--user-data-dir=' + os.path.join(tmp, 'profile'),
                '--screenshot=' + png, pathlib.Path(html).as_uri()]
        try:
            # its own session: Chrome's renderer and GPU children go down with it on a cancel or a timeout
            p = subprocess.Popen(args, cwd=tmp, env=sandbox.env(ENV), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError as e:
            return f'Chrome did not start ({e})'
        end, why = time.monotonic() + timeout, None
        try:
            while p.poll() is None:
                if cancelled():
                    why = 'cancelled'
                elif time.monotonic() > end:
                    why = f'Chrome took longer than {timeout} s'
                if why:
                    break
                time.sleep(0.2)
        finally:
            try:
                os.killpg(p.pid, signal.SIGKILL)  # also when it exited: a leftover child of the group
            except OSError:
                pass
            p.wait()
        if why:
            return why
        if not os.path.isfile(png):
            return 'Chrome wrote no screenshot'
        with open(png, 'rb') as f:
            data = f.read()
        if not data.startswith(b'\x89PNG') or len(data) < MIN_PNG:
            return 'the render came out blank (three.js not loaded from the CDN, or no WebGL)'
        with open(out, 'wb') as f:
            f.write(data)
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
