import os
import sys
from pathlib import Path

# Los tests importan main.py, artists.py... como lo hace uvicorn: desde la carpeta del servicio.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
# Sin clave de Ticketmaster: modo Demo. Importar main no conecta a la base de datos (create_engine es perezoso).
os.environ.setdefault("TICKETMASTER_API_KEY", "")
