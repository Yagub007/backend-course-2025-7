FROM node:22-alpine

WORKDIR /app

COPY package*.json ./

RUN npm install

# Копіюємо все (включно з новими файлами)
COPY . .

# Створюємо папку для кешу фотографій
RUN mkdir -p /cache

EXPOSE 8080

# Стандартна команда (але ми її перевизначимо в compose для розробки)
CMD ["node", "server.js"]