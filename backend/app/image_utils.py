import base64
import io

from fastapi import HTTPException
from PIL import Image

# Shared by the admin logo upload (routers/admin.py) and the self-service
# avatar upload (routers/auth.py) -- both need the exact same "center-crop
# to square, resize, encode as a data URI" step, just at different output
# sizes. Stored as a base64 data: URI directly in the DB column rather than
# a file under backend/public -- see models.py's SystemSettings.logo_url
# comment for why (Render's filesystem is ephemeral).


def process_square_image_to_data_url(raw: bytes, output_size: int) -> str:
    """Center-crops `raw` image bytes to a square, resizes to
    output_size x output_size, and returns it as a `data:image/png;base64,...`
    URI. Raises HTTPException(400) if the bytes aren't a readable image."""
    try:
        image = Image.open(io.BytesIO(raw))
        image.load()
    except Exception:
        raise HTTPException(status_code=400, detail="Could not read that image file")

    image = image.convert("RGBA")
    width, height = image.size
    side = min(width, height)
    left = (width - side) // 2
    top = (height - side) // 2
    image = image.crop((left, top, left + side, top + side)).resize((output_size, output_size), Image.LANCZOS)

    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"
