import io, json, os, re, subprocess, sys, tempfile, wave
from http.server import BaseHTTPRequestHandler, HTTPServer

PIPER = {'ru-denis': 'ru_RU-denis-medium', 'ru-dmitri': 'ru_RU-dmitri-medium', 'en-alba': 'en_GB-alba-medium'}
UZ = {'uz-jasur': 'jasur', 'uz-bekzod': 'bekzod', 'uz-nilufar': 'nilufar', 'uz-madina': 'madina'}
cache = {}

def speak(text, voice, path):
    if voice in UZ:
        import soundfile as sf
        if 'uz' not in cache:
            cache.clear()  # xotirani tejash
            sys.path.insert(0, 'lumo/code')
            import infer
            cache['uz'] = (infer, infer.load())
        infer, model = cache['uz']
        text = re.sub('[\u02bb\u02bc\u2018\u2019`]', "'", text)
        sf.write(path, infer.synthesize(model, text, UZ[voice]), model.config.sample_rate)
    else:
        from piper import PiperVoice
        if voice not in cache:
            cache.clear()
            cache[voice] = PiperVoice.load('voices/' + PIPER[voice] + '.onnx')
        with wave.open(path, 'wb') as w:
            cache[voice].synthesize_wav(text, w)

def make_mp3(d):
    parts = [p for p in re.split(r'(?<=[.!?…])\s+|\n+', d['text']) if p.strip()]
    frames, params = b'', None
    with tempfile.TemporaryDirectory() as tmp:
        for i, part in enumerate(parts):
            path = f'{tmp}/{i}.wav'
            speak(part, d['voice'], path)
            with wave.open(path, 'rb') as w:
                params = w.getparams()
                if i:
                    frames += bytes(int(params.framerate * d['pause']) * params.sampwidth * params.nchannels)
                frames += w.readframes(w.getnframes())
        joined = io.BytesIO()
        with wave.open(joined, 'wb') as w:
            w.setparams(params)
            w.writeframes(frames)
    audio = f"atempo={d['speed']},volume={d['volume'] / 100}"
    return subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-af', audio, '-f', 'mp3', 'pipe:1'],
                          input=joined.getvalue(), capture_output=True, check=True).stdout

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            body, code, kind = make_mp3(data), 200, 'audio/mpeg'
        except Exception as e:
            print('TTS xato:', repr(e), flush=True)
            body, code, kind = b'error', 500, 'text/plain'
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

HTTPServer(('127.0.0.1', 8000), Handler).serve_forever()
