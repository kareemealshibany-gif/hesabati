# Tiny local server for hesabati. Serves ONLY this folder, only on this laptop (127.0.0.1).
import http.server, socketserver, os, webbrowser, threading, sys
PORT = 8765
os.chdir(os.path.dirname(os.path.abspath(__file__)))
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
socketserver.TCPServer.allow_reuse_address = True
try:
    srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
except OSError:
    webbrowser.open('http://localhost:%d' % PORT); print('Already running, opening the browser.'); sys.exit(0)
threading.Timer(0.8, lambda: webbrowser.open('http://localhost:%d' % PORT)).start()
print('Hesabati is running at http://localhost:%d  (close this window to stop it)' % PORT)
srv.serve_forever()
