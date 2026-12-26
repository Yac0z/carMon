/* USER CODE BEGIN Header */
/**
  ******************************************************************************
  * @file           : main.c
  * @brief          : Main program body
  ******************************************************************************
  * @attention
  *
  * Copyright (c) 2026 STMicroelectronics.
  * All rights reserved.
  *
  * This software is licensed under terms that can be found in the LICENSE file
  * in the root directory of this software component.
  * If no LICENSE file comes with this software, it is provided AS-IS.
  *
  ******************************************************************************
  */
/* USER CODE END Header */
/* Includes ------------------------------------------------------------------*/
#include "main.h"
#include "lwip.h"

/* Private includes ----------------------------------------------------------*/
/* USER CODE BEGIN Includes */
#include "lwip/udp.h"
#include <stdio.h>
#include <string.h>
/* USER CODE END Includes */

/* Private typedef -----------------------------------------------------------*/
/* USER CODE BEGIN PTD */

/* USER CODE END PTD */

/* Private define ------------------------------------------------------------*/
/* USER CODE BEGIN PD */

/* USER CODE END PD */

/* Private macro -------------------------------------------------------------*/
/* USER CODE BEGIN PM */

/* USER CODE END PM */

/* Private variables ---------------------------------------------------------*/
CAN_HandleTypeDef hcan1;

/* USER CODE BEGIN PV */
CAN_RxHeaderTypeDef RxHeader;   // Filled by HAL: ID, DLC, etc. of the received frame
uint8_t RxData[8];              // Received payload (CAN max = 8 bytes)
struct udp_pcb *upcb;
struct ip4_addr pc_ip;
uint8_t send_udp_flag = 0;
uint8_t can_packet_to_send[11];

// ---- Diagnostic variables (add them to Live Expressions) ----
uint32_t pclk1 = 0;             // Real APB1 clock: must read 54000000
uint32_t rxCount = 0;           // Number of valid frames received
uint32_t badCount = 0;          // Frames that arrived but with wrong content
uint8_t  lastCounter = 0;       // Counter byte (TxData[3]) of the last valid frame
uint32_t esr = 0;

/* USER CODE END PV */

/* Private function prototypes -----------------------------------------------*/
void SystemClock_Config(void);
static void MX_GPIO_Init(void);
static void MX_CAN1_Init(void);
/* USER CODE BEGIN PFP */

/* USER CODE END PFP */

/* Private user code ---------------------------------------------------------*/
/* USER CODE BEGIN 0 */

/* USER CODE END 0 */

/**
  * @brief  The application entry point.
  * @retval int
  */
int main(void)
{

  /* USER CODE BEGIN 1 */

  /* USER CODE END 1 */

  /* MCU Configuration--------------------------------------------------------*/

  /* Reset of all peripherals, Initializes the Flash interface and the Systick. */
  HAL_Init();

  /* USER CODE BEGIN Init */

  /* USER CODE END Init */

  /* Configure the system clock */
  SystemClock_Config();

  /* USER CODE BEGIN SysInit */

  /* USER CODE END SysInit */

  /* Initialize all configured peripherals */
  MX_GPIO_Init();
  MX_CAN1_Init();
  MX_LWIP_Init();
  /* USER CODE BEGIN 2 */

  IP4_ADDR(&pc_ip, 192, 168, 137, 1); // IP de votre PC
  upcb = udp_new();
  udp_bind(upcb, IP_ADDR_ANY, 7000);   // Port local STM32
  udp_connect(upcb, &pc_ip, 8000);     // Port distant PC
  // Confirm that the clock tree matches our bit timing calculation
  pclk1 = HAL_RCC_GetPCLK1Freq();

  // ---- Configure the reception filter (mandatory, otherwise everything is rejected) ----
  CAN_FilterTypeDef canFilter;

  canFilter.FilterBank  = 0;                        // Filter bank 0
  canFilter.FilterMode  = CAN_FILTERMODE_IDMASK;    // ID + mask mode
  canFilter.FilterScale = CAN_FILTERSCALE_32BIT;    // One 32-bit filter

  // A standard 11-bit ID is placed in the top bits of the register, hence the << 5
  canFilter.FilterIdHigh     = 0x123 << 5;          // Accept ID 0x123 (same as the transmitter)
  canFilter.FilterIdLow      = 0x0000;              // IDE = 0 (standard), RTR = 0 (data)
  canFilter.FilterMaskIdHigh = 0x7FF << 5;          // All 11 ID bits must match
  canFilter.FilterMaskIdLow  = 0x0004;              // Also compare IDE, so extended frames are rejected

  canFilter.FilterFIFOAssignment = CAN_RX_FIFO0;    // Accepted frames go to FIFO 0
  canFilter.FilterActivation     = ENABLE;          // Turn the filter on
  canFilter.SlaveStartFilterBank = 14;              // Only meaningful on dual-CAN chips, harmless here

  if (HAL_CAN_ConfigFilter(&hcan1, &canFilter) != HAL_OK)
  {
      Error_Handler();   // Fast LED blinking = error
  }

  // ---- Start CAN (filter must be configured BEFORE this) ----
  if (HAL_CAN_Start(&hcan1) != HAL_OK)
  {
      Error_Handler();
  }

  // ---- Enable the interrupt "message pending in FIFO 0" ----
  if (HAL_CAN_ActivateNotification(&hcan1, CAN_IT_RX_FIFO0_MSG_PENDING) != HAL_OK)
  {
      Error_Handler();
  }

  // Startup indicator: LED on for 1 second means CAN started OK, then it turns off
  HAL_GPIO_WritePin(LED_GREEN_GPIO_Port, LED_GREEN_Pin, GPIO_PIN_SET);
  HAL_Delay(1000);
  HAL_GPIO_WritePin(LED_GREEN_GPIO_Port, LED_GREEN_Pin, GPIO_PIN_RESET);
  /* USER CODE END 2 */

  /* Infinite loop */
  /* USER CODE BEGIN WHILE */
  while (1)
  {
    /* USER CODE END WHILE */

    /* USER CODE BEGIN 3 */

	  // 1. Traitement indispensable de la pile LwIP
	      MX_LWIP_Process();

	      // 2. Envoi de la trame CAN reçue vers le PC via UDP
	      if (send_udp_flag)
	      {
	          send_udp_flag = 0;
	          struct pbuf *p = pbuf_alloc(PBUF_TRANSPORT, 11, PBUF_RAM);
	          if (p != NULL)
	          {
	              pbuf_take(p, can_packet_to_send, 11);
	              udp_send(upcb, p);
	              pbuf_free(p);
	          }
	      }
	      esr = hcan1.Instance->ESR;
	      HAL_Delay(10); // Réduit pour plus de réactivité réseau
  }
  /* USER CODE END 3 */
}

/**
  * @brief System Clock Configuration
  * @retval None
  */
void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  /** Configure the main internal regulator output voltage
  */
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  /** Initializes the RCC Oscillators according to the specified parameters
  * in the RCC_OscInitTypeDef structure.
  */
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 25;
  RCC_OscInitStruct.PLL.PLLN = 432;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 2;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  /** Activate the Over-Drive mode
  */
  if (HAL_PWREx_EnableOverDrive() != HAL_OK)
  {
    Error_Handler();
  }

  /** Initializes the CPU, AHB and APB buses clocks
  */
  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK|RCC_CLOCKTYPE_SYSCLK
                              |RCC_CLOCKTYPE_PCLK1|RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV4;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV2;

  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_7) != HAL_OK)
  {
    Error_Handler();
  }
}

/**
  * @brief CAN1 Initialization Function
  * @param None
  * @retval None
  */
static void MX_CAN1_Init(void)
{

  /* USER CODE BEGIN CAN1_Init 0 */

  /* USER CODE END CAN1_Init 0 */

  /* USER CODE BEGIN CAN1_Init 1 */

  /* USER CODE END CAN1_Init 1 */
  hcan1.Instance = CAN1;
  hcan1.Init.Prescaler = 6;
  hcan1.Init.Mode = CAN_MODE_NORMAL;
  hcan1.Init.SyncJumpWidth = CAN_SJW_1TQ;
  hcan1.Init.TimeSeg1 = CAN_BS1_15TQ;
  hcan1.Init.TimeSeg2 = CAN_BS2_2TQ;
  hcan1.Init.TimeTriggeredMode = DISABLE;
  hcan1.Init.AutoBusOff = ENABLE;
  hcan1.Init.AutoWakeUp = DISABLE;
  hcan1.Init.AutoRetransmission = ENABLE;
  hcan1.Init.ReceiveFifoLocked = DISABLE;
  hcan1.Init.TransmitFifoPriority = DISABLE;
  if (HAL_CAN_Init(&hcan1) != HAL_OK)
  {
    Error_Handler();
  }
  /* USER CODE BEGIN CAN1_Init 2 */

  /* USER CODE END CAN1_Init 2 */

}

/**
  * @brief GPIO Initialization Function
  * @param None
  * @retval None
  */
static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  /* USER CODE BEGIN MX_GPIO_Init_1 */

  /* USER CODE END MX_GPIO_Init_1 */

  /* GPIO Ports Clock Enable */
  __HAL_RCC_GPIOG_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOI_CLK_ENABLE();
  __HAL_RCC_GPIOH_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  /*Configure GPIO pin Output Level */
  HAL_GPIO_WritePin(LED_GREEN_GPIO_Port, LED_GREEN_Pin, GPIO_PIN_RESET);

  /*Configure GPIO pin : LED_GREEN_Pin */
  GPIO_InitStruct.Pin = LED_GREEN_Pin;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(LED_GREEN_GPIO_Port, &GPIO_InitStruct);

  /* USER CODE BEGIN MX_GPIO_Init_2 */

  /* USER CODE END MX_GPIO_Init_2 */
}

/* USER CODE BEGIN 4 */

// Called automatically by HAL when a frame that passed the filter is in FIFO 0
void HAL_CAN_RxFifo0MsgPendingCallback(CAN_HandleTypeDef *hcan)
{
    // Read the frame: header goes in RxHeader, payload in RxData
	if (HAL_CAN_GetRxMessage(hcan, CAN_RX_FIFO0, &RxHeader, RxData) != HAL_OK)
	    {
	        Error_Handler();
	    }

	    if (RxHeader.StdId == 0x123 && RxHeader.DLC == 4 &&
	        RxData[0] == 0xAA && RxData[1] == 0xBB && RxData[2] == 0xCC)
	    {
	        rxCount++;
	        lastCounter = RxData[3];

	        // Remplissage du paquet UDP
	        can_packet_to_send[0] = (RxHeader.StdId >> 8) & 0xFF;
	        can_packet_to_send[1] = RxHeader.StdId & 0xFF;
	        can_packet_to_send[2] = RxHeader.DLC;
	        for(int i = 0; i < 8; i++) {
	            can_packet_to_send[3 + i] = RxData[i];
	        }
	        send_udp_flag = 1; // Demande l'envoi dans la boucle principale

	        HAL_GPIO_TogglePin(LED_GREEN_GPIO_Port, LED_GREEN_Pin);
	    }
    else
    {
        badCount++;   // Frame arrived but content differs: LED does NOT toggle
    }
}
/* USER CODE END 4 */

/**
  * @brief  This function is executed in case of error occurrence.
  * @retval None
  */
void Error_Handler(void)
{
  /* USER CODE BEGIN Error_Handler_Debug */
  /* User can add his own implementation to report the HAL error return state */
  __disable_irq();
  while (1)
  {
	  HAL_GPIO_TogglePin(LED_GREEN_GPIO_Port, LED_GREEN_Pin);
	       // HAL_Delay() can't be used here, because interrupts are disabled and SysTick stops.
	       // This busy-wait gives a fast blink of roughly 0.1 s.
	       for (volatile uint32_t i = 0; i < 2000000; i++);
  }
  /* USER CODE END Error_Handler_Debug */
}
#ifdef USE_FULL_ASSERT
/**
  * @brief  Reports the name of the source file and the source line number
  *         where the assert_param error has occurred.
  * @param  file: pointer to the source file name
  * @param  line: assert_param error line source number
  * @retval None
  */
void assert_failed(uint8_t *file, uint32_t line)
{
  /* USER CODE BEGIN 6 */
  /* User can add his own implementation to report the file name and line number,
     ex: printf("Wrong parameters value: file %s on line %d\r\n", file, line) */
  /* USER CODE END 6 */
}
#endif /* USE_FULL_ASSERT */
