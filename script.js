/* ==========================================================================
   SkyPulse — Live Weather Dashboard (Open-Meteo Fetch API + LocalStorage)
   ========================================================================== */

const GEOCODING_API_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
const LAST_CITY_KEY = "skypulse_last_city_v1";

/* Mapping of Open-Meteo WMO weather codes to readable labels and icons */
const WEATHER_CODES = {
  0: { label: "Clear sky", icon: "☀️" },
  1: { label: "Mainly clear", icon: "🌤️" },
  2: { label: "Partly cloudy", icon: "⛅" },
  3: { label: "Overcast", icon: "☁️" },
  45: { label: "Fog", icon: "🌫️" },
  48: { label: "Depositing rime fog", icon: "🌫️" },
  51: { label: "Light drizzle", icon: "🌦️" },
  53: { label: "Moderate drizzle", icon: "🌦️" },
  55: { label: "Dense drizzle", icon: "🌧️" },
  56: { label: "Light freezing drizzle", icon: "🌧️" },
  57: { label: "Dense freezing drizzle", icon: "🌧️" },
  61: { label: "Slight rain", icon: "🌧️" },
  63: { label: "Moderate rain", icon: "🌧️" },
  65: { label: "Heavy rain", icon: "🌧️" },
  66: { label: "Light freezing rain", icon: "🌧️" },
  67: { label: "Heavy freezing rain", icon: "🌧️" },
  71: { label: "Slight snow", icon: "❄️" },
  73: { label: "Moderate snow", icon: "❄️" },
  75: { label: "Heavy snow", icon: "❄️" },
  77: { label: "Snow grains", icon: "❄️" },
  80: { label: "Slight rain showers", icon: "🌦️" },
  81: { label: "Moderate rain showers", icon: "🌧️" },
  82: { label: "Violent rain showers", icon: "🌧️" },
  85: { label: "Slight snow showers", icon: "🌨️" },
  86: { label: "Heavy snow showers", icon: "🌨️" },
  95: { label: "Thunderstorm", icon: "⛈️" },
  96: { label: "Thunderstorm with slight hail", icon: "⛈️" },
  99: { label: "Thunderstorm with heavy hail", icon: "⛈️" },
};

/* DOM References */
const searchForm = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const searchBtnLabel = document.getElementById("search-btn-label");
const loadingIndicator = document.getElementById("loading-indicator");
const statusMessage = document.getElementById("status-message");
const welcomeState = document.getElementById("welcome-state");
const weatherResults = document.getElementById("weather-results");

const currentCityEl = document.getElementById("current-city");
const currentDatetimeEl = document.getElementById("current-datetime");
const currentConditionEl = document.getElementById("current-condition");
const currentIconEl = document.getElementById("current-icon");
const currentTempEl = document.getElementById("current-temp");
const feelsLikeEl = document.getElementById("feels-like");
const humidityEl = document.getElementById("humidity");
const windSpeedEl = document.getElementById("wind-speed");
const forecastGrid = document.getElementById("forecast-grid");

/**
 * Returns a readable label and icon object for any Open-Meteo weather code.
 */
function getWeatherInfo(code) {
  return WEATHER_CODES[code] || { label: "Weather unavailable", icon: "🌡️" };
}

/**
 * Toggles loading spinner visibility and disables/restores the Search button.
 */
function setLoading(isLoading) {
  searchBtn.disabled = isLoading;
  searchBtn.setAttribute("aria-busy", String(isLoading));
  searchBtnLabel.textContent = isLoading ? "Searching..." : "Search";
  loadingIndicator.hidden = !isLoading;
}

/**
 * Shows an error or validation message using textContent (never innerHTML).
 */
function showError(message) {
  statusMessage.textContent = message;
  statusMessage.hidden = false;
}

/**
 * Hides any active error/validation message.
 */
function clearError() {
  statusMessage.textContent = "";
  statusMessage.hidden = true;
}

/**
 * Formats an ISO local date-time string (e.g. "2026-12-07T14:30") cleanly.
 */
function formatLocalDateTime(isoDateTime, timezoneAbbr) {
  if (!isoDateTime || typeof isoDateTime !== "string") {
    return "Local time unavailable";
  }

  const [datePart, timePart] = isoDateTime.split("T");
  const parsedDate = new Date(`${datePart}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) {
    return isoDateTime;
  }

  const dateLabel = parsedDate.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (!timePart) {
    return dateLabel;
  }

  const tzSuffix = timezoneAbbr ? ` (${timezoneAbbr})` : "";
  return `${dateLabel} • ${timePart}${tzSuffix}`;
}

/**
 * Formats a YYYY-MM-DD forecast date into a readable short label (e.g. "Mon, 7 Dec").
 */
function formatForecastDate(dateString) {
  const parsed = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return dateString;
  }
  return parsed.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/**
 * Safely saves the last successfully searched city name in LocalStorage.
 */
function saveLastCity(cityName) {
  try {
    if (typeof cityName === "string" && cityName.trim()) {
      localStorage.setItem(LAST_CITY_KEY, JSON.stringify(cityName.trim()));
    }
  } catch {
    /* Ignore storage errors if LocalStorage is blocked or full */
  }
}

/**
 * Safely loads the last searched city from LocalStorage.
 * Returns null if missing, corrupted, or invalid.
 */
function loadLastCity() {
  try {
    const raw = localStorage.getItem(LAST_CITY_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (typeof parsed !== "string") {
      localStorage.removeItem(LAST_CITY_KEY);
      return null;
    }

    const cleaned = parsed.trim();
    if (!cleaned || cleaned.length > 100) {
      localStorage.removeItem(LAST_CITY_KEY);
      return null;
    }

    return cleaned;
  } catch {
    try {
      localStorage.removeItem(LAST_CITY_KEY);
    } catch {
      /* Ignore storage removal errors */
    }
    return null;
  }
}

/**
 * Looks up geographic coordinates for a city name via Open-Meteo Geocoding API.
 */
async function findCity(name) {
  const url = `${GEOCODING_API_URL}?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
  let response;

  try {
    response = await fetch(url);
  } catch {
    const networkErr = new Error(
      "Network error: unable to reach the weather service. Please check your internet connection."
    );
    networkErr.type = "NETWORK_ERROR";
    throw networkErr;
  }

  if (!response.ok) {
    const apiErr = new Error(
      `Geocoding API returned an error (HTTP ${response.status}). Please try again.`
    );
    apiErr.type = "API_ERROR";
    throw apiErr;
  }

  const data = await response.json();
  if (!data.results || data.results.length === 0) {
    const notFoundErr = new Error(
      `City "${name}" not found. Please check the spelling and try another city.`
    );
    notFoundErr.type = "CITY_NOT_FOUND";
    throw notFoundErr;
  }

  return data.results[0];
}

/**
 * Fetches current weather and 5-day forecast from Open-Meteo Forecast API.
 */
async function getWeather(latitude, longitude) {
  const url =
    `${FORECAST_API_URL}?latitude=${encodeURIComponent(latitude)}` +
    `&longitude=${encodeURIComponent(longitude)}` +
    "&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
    "&timezone=auto&forecast_days=5";

  let response;

  try {
    response = await fetch(url);
  } catch {
    const networkErr = new Error(
      "Network error: unable to reach the weather forecast service. Please check your internet connection."
    );
    networkErr.type = "NETWORK_ERROR";
    throw networkErr;
  }

  if (!response.ok) {
    const apiErr = new Error(
      `Forecast API returned an error (HTTP ${response.status}). Please try again.`
    );
    apiErr.type = "API_ERROR";
    throw apiErr;
  }

  const data = await response.json();
  if (!data.current || !data.daily) {
    const formatErr = new Error("Unexpected weather data received from the API.");
    formatErr.type = "API_ERROR";
    throw formatErr;
  }

  return data;
}

/**
 * Builds a single forecast card safely using DOM creation and textContent.
 */
function createForecastCard(dateStr, weatherCode, maxTemp, minTemp) {
  const info = getWeatherInfo(weatherCode);

  const card = document.createElement("article");
  card.className = "glass-card forecast-card";

  const dateEl = document.createElement("h3");
  dateEl.className = "forecast-date";
  dateEl.textContent = formatForecastDate(dateStr);

  const iconEl = document.createElement("span");
  iconEl.className = "forecast-icon";
  iconEl.setAttribute("aria-hidden", "true");
  iconEl.textContent = info.icon;

  const conditionEl = document.createElement("p");
  conditionEl.className = "forecast-condition";
  conditionEl.textContent = info.label;

  const tempsRow = document.createElement("div");
  tempsRow.className = "forecast-temps";

  const maxEl = document.createElement("span");
  maxEl.className = "temp-max";
  maxEl.textContent = `Max: ${Math.round(maxTemp)}°C`;

  const minEl = document.createElement("span");
  minEl.className = "temp-min";
  minEl.textContent = `Min: ${Math.round(minTemp)}°C`;

  tempsRow.appendChild(maxEl);
  tempsRow.appendChild(minEl);

  card.appendChild(dateEl);
  card.appendChild(iconEl);
  card.appendChild(conditionEl);
  card.appendChild(tempsRow);

  return card;
}

/**
 * Renders current weather and the 5-day forecast into the dashboard DOM.
 */
async function renderWeather(city, weather) {
  const locationParts = [city.name, city.country].filter(Boolean);
  currentCityEl.textContent = locationParts.join(", ");

  const current = weather.current;
  const currentInfo = getWeatherInfo(current.weather_code);

  currentDatetimeEl.textContent = formatLocalDateTime(
    current.time,
    weather.timezone_abbreviation
  );
  currentConditionEl.textContent = currentInfo.label;
  currentIconEl.textContent = currentInfo.icon;
  currentTempEl.textContent = `${Math.round(current.temperature_2m)}°C`;

  feelsLikeEl.textContent = `${Math.round(current.apparent_temperature)}°C`;
  humidityEl.textContent = `${Math.round(current.relative_humidity_2m)}%`;
  windSpeedEl.textContent = `${Math.round(current.wind_speed_10m)} km/h`;

  /* Build 5 forecast cards safely */
  const daily = weather.daily;
  const fragment = document.createDocumentFragment();
  const daysCount = Math.min(5, daily.time.length);

  for (let i = 0; i < daysCount; i += 1) {
    const card = createForecastCard(
      daily.time[i],
      daily.weather_code[i],
      daily.temperature_2m_max[i],
      daily.temperature_2m_min[i]
    );
    fragment.appendChild(card);
  }

  forecastGrid.replaceChildren(fragment);
  welcomeState.hidden = true;
  weatherResults.hidden = false;
}

/**
 * Runs a full city lookup -> forecast fetch -> DOM render cycle with loading and error handling.
 */
async function fetchAndDisplayCity(cityName) {
  clearError();
  setLoading(true);

  try {
    const city = await findCity(cityName);
    const weather = await getWeather(city.latitude, city.longitude);
    await renderWeather(city, weather);
    saveLastCity(city.name);
  } catch (error) {
    showError(error.message || "Something went wrong while fetching weather data.");
  } finally {
    setLoading(false);
  }
}

/**
 * Handles search form submission (Add button or Enter key) with empty-input validation.
 */
async function handleSearch(event) {
  if (event) {
    event.preventDefault();
  }

  const query = cityInput.value.trim();
  if (!query) {
    cityInput.setAttribute("aria-invalid", "true");
    showError("Please enter a city name before searching.");
    cityInput.focus();
    return;
  }

  cityInput.removeAttribute("aria-invalid");
  await fetchAndDisplayCity(query);
}

/* ==================== EVENT LISTENERS & INITIAL LOAD ==================== */

searchForm.addEventListener("submit", handleSearch);

cityInput.addEventListener("input", () => {
  if (cityInput.getAttribute("aria-invalid") === "true" && cityInput.value.trim()) {
    cityInput.removeAttribute("aria-invalid");
    clearError();
  }
});

document.addEventListener("DOMContentLoaded", () => {
  const lastCity = loadLastCity();
  if (lastCity) {
    cityInput.value = lastCity;
    fetchAndDisplayCity(lastCity);
  }
});
